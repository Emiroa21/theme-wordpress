import fs from 'node:fs';
import {
  activeLockOwner,
  createSiteSources,
  ensureSites,
  listSiteSlugs,
  readActiveSite,
  readSiteManifest,
  resolveStudioPaths,
  slugifySiteName,
  SiteError,
  type StudioPaths,
  writeActiveSite,
  writeSiteManifest,
  DEFAULT_SITE,
  isSiteSlug,
} from '@workspace/wordpress-runtime';

import { HttpError } from '../errors.js';
import { ExportManager } from './exports.js';
import { readSettings, saveSettings } from './settings.js';
import { StateStore } from './state-store.js';
import { type DiskFree, StorageGuard } from './storage.js';
import { syncTheme } from './theme-sync.js';
import type { CreateSiteInput, ManagedRuntime, Site, UpdateSiteInput } from './types.js';

/** Servicios de un sitio; se conservan mientras viva el proceso. */
export interface SiteContext {
  paths: StudioPaths;
  store: StateStore;
  storage: StorageGuard;
  exports: ExportManager;
}

export interface ActiveSiteContext extends SiteContext {
  runtime: ManagedRuntime;
}

export interface SiteManagerDeps {
  projectRoot: string;
  runtimeFactory: (slug: string) => ManagedRuntime;
  /** Inyectable en pruebas. */
  diskFree?: DiskFree;
  onError?: (error: unknown) => void;
  /** Hay una ejecución de IA usando el sitio activo. */
  isBusy?: () => boolean;
}

/**
 * Sitios del estudio. Solo hay un WordPress en marcha: el del sitio activo.
 * Las operaciones que cambian algo se llaman desde la cola `writes` de la API.
 */
export class SiteManager {
  readonly #deps: SiteManagerDeps;
  readonly #contexts = new Map<string, SiteContext>();
  #activeSlug: string;
  #runtime: ManagedRuntime;
  /** Encadena la parada del WordPress anterior y el arranque del siguiente. */
  #switching: Promise<void> = Promise.resolve();

  constructor(deps: SiteManagerDeps) {
    this.#deps = deps;
    const slugs = ensureSites(deps.projectRoot);
    this.#activeSlug =
      readActiveSite(deps.projectRoot) ?? (slugs.includes(DEFAULT_SITE) ? DEFAULT_SITE : slugs[0]!);
    writeActiveSite(deps.projectRoot, this.#activeSlug);
    this.#context(this.#activeSlug);
    this.#runtime = deps.runtimeFactory(this.#activeSlug);
  }

  current(): ActiveSiteContext {
    return { ...this.#context(this.#activeSlug), runtime: this.#runtime };
  }

  /** Arranca el WordPress del sitio activo sin bloquear. */
  start(): void {
    void this.#runtime.start();
  }

  /** Espera a que termine el cambio de sitio en curso. */
  whenSwitched(): Promise<void> {
    return this.#switching;
  }

  async stop(): Promise<void> {
    await this.#switching;
    await this.#runtime.stop();
  }

  runRetention(): void {
    for (const slug of listSiteSlugs(this.#deps.projectRoot)) this.#context(slug).exports.runRetention();
  }

  list(): Site[] {
    return listSiteSlugs(this.#deps.projectRoot).map((slug) => this.get(slug));
  }

  get(slug: string): Site {
    this.#assertExists(slug);
    const manifest = readSiteManifest(this.#deps.projectRoot, slug);
    const paths = resolveStudioPaths(this.#deps.projectRoot, slug);
    return {
      slug,
      name: manifest.name,
      description: manifest.description,
      themeSlug: manifest.themeSlug,
      accentColor: readSettings(paths).accentColor,
      createdAt: manifest.createdAt,
      updatedAt: manifest.updatedAt,
      active: slug === this.#activeSlug,
      installed: fs.existsSync(paths.htdocsDir) && fs.readdirSync(paths.htdocsDir).length > 0,
    };
  }

  create(input: CreateSiteInput): Site {
    const name = input.name.trim();
    if (!name) throw new HttpError(400, 'BAD_REQUEST', 'El nombre del sitio no puede estar vacío.');
    const slug = input.slug ?? this.#freeSlug(slugifySiteName(name));
    if (this.#isTaken(slug)) {
      throw new HttpError(409, 'SITE_EXISTS', `Ya existe un sitio o datos locales con el identificador «${slug}».`);
    }
    try {
      createSiteSources(this.#deps.projectRoot, {
        slug,
        name,
        ...(input.description ? { description: input.description.trim() } : {}),
        ...(input.accentColor ? { accentColor: input.accentColor } : {}),
      });
    } catch (error) {
      if (error instanceof SiteError) {
        throw new HttpError(error.code === 'EXISTS' ? 409 : 400, error.code === 'EXISTS' ? 'SITE_EXISTS' : 'BAD_REQUEST', error.message);
      }
      throw error;
    }
    const paths = resolveStudioPaths(this.#deps.projectRoot, slug);
    try {
      // Lleva el nombre y el color a style.css y theme.json del tema nuevo.
      saveSettings(paths, readSettings(paths));
    } catch (error) {
      fs.rmSync(paths.siteSourceDir, { recursive: true, force: true });
      throw error;
    }
    return this.get(slug);
  }

  update(slug: string, input: UpdateSiteInput): Site {
    this.#assertExists(slug);
    const manifest = readSiteManifest(this.#deps.projectRoot, slug);
    const name = input.name?.trim();
    if (name === '') throw new HttpError(400, 'BAD_REQUEST', 'El nombre del sitio no puede estar vacío.');
    writeSiteManifest(this.#deps.projectRoot, slug, {
      ...manifest,
      name: name ?? manifest.name,
      description: input.description?.trim() ?? manifest.description,
      updatedAt: new Date().toISOString(),
    });
    return this.get(slug);
  }

  async delete(slug: string, options: { deleteSources?: boolean } = {}): Promise<void> {
    this.#assertExists(slug);
    if (slug === this.#activeSlug) {
      throw new HttpError(409, 'SITE_ACTIVE', 'No se puede borrar el sitio activo. Activa otro primero.');
    }
    // El WordPress anterior puede estar todavía cerrándose.
    await this.#switching;
    const context = this.#context(slug);
    this.#assertUnlocked(context.paths);
    if (context.exports.list().some((record) => record.inUse)) {
      throw new HttpError(409, 'EXPORT_IN_USE', 'Hay una descarga en curso de este sitio.');
    }
    fs.rmSync(context.paths.siteDir, { recursive: true, force: true });
    if (options.deleteSources) fs.rmSync(context.paths.siteSourceDir, { recursive: true, force: true });
    this.#contexts.delete(slug);
  }

  /** Cambia de sitio. La parada y el arranque ocurren en segundo plano. */
  activate(slug: string): Site {
    this.#assertExists(slug);
    if (slug === this.#activeSlug && this.#runtime.getStatus().state !== 'error') return this.get(slug);
    if (this.#deps.isBusy?.()) {
      throw new HttpError(409, 'AI_BUSY', 'Hay una ejecución de IA en curso: espera o cancélala antes de cambiar de sitio.');
    }
    const context = this.#context(slug);
    this.#assertUnlocked(context.paths);
    const next = this.#deps.runtimeFactory(slug);
    const previous = this.#runtime;
    writeActiveSite(this.#deps.projectRoot, slug);
    this.#activeSlug = slug;
    this.#runtime = next;
    this.#switching = this.#switching
      .then(async () => {
        await previous.stop();
        // Si entretanto se eligió otro sitio, este no llega a arrancar.
        if (this.#runtime === next) void next.start();
      })
      .catch((error: unknown) => {
        this.#deps.onError?.(error);
        if (this.#runtime === next) void next.start();
      });
    return this.get(slug);
  }

  #context(slug: string): SiteContext {
    let context = this.#contexts.get(slug);
    if (!context) {
      const paths = resolveStudioPaths(this.#deps.projectRoot, slug);
      const store = new StateStore(paths.studioDir);
      const storage = new StorageGuard(paths, store, this.#deps.diskFree);
      const runtime = () => {
        if (slug !== this.#activeSlug) throw new HttpError(409, 'SITE_CHANGED', 'El sitio activo cambió.');
        return this.#runtime;
      };
      const exports = new ExportManager({
        paths,
        store,
        storage,
        runtime,
        syncTheme: () => syncTheme(runtime(), paths),
      });
      exports.init();
      context = { paths, store, storage, exports };
      this.#contexts.set(slug, context);
    }
    return context;
  }

  #assertExists(slug: string): void {
    if (!isSiteSlug(slug) || !listSiteSlugs(this.#deps.projectRoot).includes(slug)) {
      throw new HttpError(404, 'NOT_FOUND', 'El sitio no existe.');
    }
  }

  #assertUnlocked(paths: StudioPaths): void {
    const owner = activeLockOwner(paths.lockFile);
    if (owner !== null) {
      throw new HttpError(409, 'SITE_IN_USE', `Otro proceso (PID ${owner}) está usando este sitio.`);
    }
  }

  #isTaken(slug: string): boolean {
    const paths = resolveStudioPaths(this.#deps.projectRoot, slug);
    return fs.existsSync(paths.siteSourceDir) || fs.existsSync(paths.siteDir);
  }

  #freeSlug(base: string): string {
    let slug = base;
    for (let n = 2; this.#isTaken(slug); n += 1) {
      const suffix = `-${n}`;
      slug = `${base.slice(0, 40 - suffix.length)}${suffix}`;
    }
    return slug;
  }
}
