/**
 * Sitios del estudio: cada uno tiene sus fuentes en `sites/<slug>` y sus datos
 * locales (WordPress, SQLite, exportaciones) en `.local/sites/<slug>`.
 */
import fs from 'node:fs';
import path from 'node:path';

import { activeLockOwner, RuntimeLockedError } from './lock.js';
import { DEFAULT_SITE, isSiteSlug, resolveStudioPaths, TEMPLATE_THEME, writeFileAtomic } from './paths.js';

export interface SiteManifest {
  name: string;
  description: string;
  /** Carpeta del tema en wp-content/themes. */
  themeSlug: string;
  createdAt: string;
  updatedAt: string;
  /** Marca (la API la valida con el contrato). */
  settings: Record<string, unknown>;
}

export interface NewSite {
  slug: string;
  name: string;
  description?: string;
  accentColor?: string;
}

export class SiteError extends Error {
  constructor(
    readonly code: 'INVALID_SLUG' | 'EXISTS' | 'NOT_FOUND',
    message: string,
  ) {
    super(message);
    this.name = 'SiteError';
  }
}

const TEXT_FILES = new Set(['.php', '.html', '.json', '.css', '.scss', '.js', '.ts', '.md', '.txt', '.pot']);
const SKIPPED = new Set(['node_modules', '.git', 'build', 'vendor', 'dist']);

/** «Clínica Dental Núñez» → `clinica-dental-nunez`. */
export function slugifySiteName(name: string): string {
  const base = name
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const prefixed = /^[a-z]/.test(base) ? base : `sitio-${base}`;
  const slug = prefixed.slice(0, 40).replace(/-+$/, '');
  return slug.length >= 2 && !slug.startsWith('twenty') ? slug : 'sitio';
}

function readJson(file: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
    return value !== null && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;
const text = (value: unknown, fallback: string): string => (typeof value === 'string' ? value : fallback);

export function listSiteSlugs(projectRoot: string): string[] {
  const dir = path.join(projectRoot, 'sites');
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && isSiteSlug(e.name) && fs.existsSync(path.join(dir, e.name, 'site.json')))
    .map((e) => e.name)
    .sort();
}

export function readSiteManifest(projectRoot: string, slug: string): SiteManifest {
  if (!isSiteSlug(slug) || !fs.existsSync(path.join(projectRoot, 'sites', slug, 'site.json'))) {
    throw new SiteError('NOT_FOUND', `El sitio «${slug}» no existe.`);
  }
  const paths = resolveStudioPaths(projectRoot, slug);
  const raw = readJson(paths.configFile);
  const epoch = new Date(0).toISOString();
  return {
    name: text(raw.name, slug),
    description: text(raw.description, ''),
    themeSlug: paths.themeSlug,
    createdAt: text(raw.createdAt, epoch),
    updatedAt: text(raw.updatedAt, epoch),
    settings: raw.settings !== null && typeof raw.settings === 'object' ? (raw.settings as Record<string, unknown>) : {},
  };
}

export function writeSiteManifest(projectRoot: string, slug: string, manifest: SiteManifest): void {
  writeFileAtomic(resolveStudioPaths(projectRoot, slug).configFile, json(manifest));
}

export function writeActiveSite(projectRoot: string, slug: string): void {
  writeFileAtomic(resolveStudioPaths(projectRoot, slug).activeSiteFile, json({ slug }));
}

/** Copia la plantilla sustituyendo su slug (text domain, patrones, identificadores). */
function copyTemplate(source: string, target: string, themeSlug: string): void {
  fs.mkdirSync(target, { recursive: true });
  for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
    if (SKIPPED.has(entry.name)) continue;
    const from = path.join(source, entry.name);
    const to = path.join(target, entry.name);
    if (entry.isDirectory()) copyTemplate(from, to, themeSlug);
    else if (!entry.isFile()) continue;
    else if (themeSlug !== TEMPLATE_THEME && TEXT_FILES.has(path.extname(entry.name).toLowerCase())) {
      fs.writeFileSync(to, fs.readFileSync(from, 'utf8').replaceAll(TEMPLATE_THEME, themeSlug));
    } else fs.copyFileSync(from, to);
  }
}

/**
 * Crea `sites/<slug>` a partir de la plantilla. Se prepara en una carpeta oculta
 * y se publica con un solo rename: nunca queda un sitio a medias.
 */
export function createSiteSources(
  projectRoot: string,
  site: NewSite,
  options: { themeSlug?: string; keepTemplateTexts?: boolean } = {},
): void {
  if (!isSiteSlug(site.slug) || site.slug.startsWith('twenty')) {
    throw new SiteError('INVALID_SLUG', `Identificador de sitio no válido: «${site.slug}».`);
  }
  const paths = resolveStudioPaths(projectRoot, site.slug);
  if (fs.existsSync(paths.siteSourceDir)) throw new SiteError('EXISTS', `El sitio «${site.slug}» ya existe.`);
  const themeSlug = options.themeSlug ?? site.slug;
  const template = path.join(paths.themesDir, TEMPLATE_THEME);
  if (!fs.existsSync(template)) throw new SiteError('NOT_FOUND', 'Falta la plantilla wordpress/themes/studio-theme.');

  const staging = path.join(paths.sitesDir, `.${site.slug}.partial`);
  fs.rmSync(staging, { recursive: true, force: true });
  try {
    copyTemplate(template, path.join(staging, 'theme'), themeSlug);

    const baseBlueprint = path.join(paths.wordpressDir, 'studio.blueprint.json');
    if (fs.existsSync(baseBlueprint)) {
      const source = fs.readFileSync(baseBlueprint, 'utf8').replaceAll(`${TEMPLATE_THEME}/`, `${themeSlug}/`);
      const blueprint = JSON.parse(source) as Record<string, unknown>;
      if (!options.keepTemplateTexts) {
        blueprint.siteTitle = site.name;
        if (site.description) blueprint.tagline = site.description.slice(0, 160);
      }
      fs.writeFileSync(path.join(staging, 'blueprint.json'), json(blueprint));
    }

    const base = readJson(path.join(paths.wordpressDir, 'studio.config.json'));
    const settings = options.keepTemplateTexts
      ? base
      : {
          ...base,
          themeName: site.name.slice(0, 80),
          description: site.description ?? '',
          ...(site.accentColor ? { accentColor: site.accentColor } : {}),
        };
    const now = new Date().toISOString();
    const manifest: SiteManifest = {
      name: site.name,
      description: site.description ?? '',
      themeSlug,
      createdAt: now,
      updatedAt: now,
      settings,
    };
    fs.writeFileSync(path.join(staging, 'site.json'), json(manifest));
    fs.renameSync(staging, paths.siteSourceDir);
  } catch (error) {
    fs.rmSync(staging, { recursive: true, force: true });
    throw error;
  }
}

/** Mueve los datos de la antigua estructura de un solo sitio a `.local/sites/principal`. */
function migrateLegacyData(projectRoot: string): void {
  const paths = resolveStudioPaths(projectRoot, DEFAULT_SITE);
  const legacy = path.join(paths.localDir, 'wordpress-site');
  if (!fs.existsSync(paths.siteSourceDir) || !fs.existsSync(legacy) || fs.existsSync(paths.siteDir)) return;
  const owner = activeLockOwner(path.join(legacy, 'runtime.lock'));
  if (owner !== null) throw new RuntimeLockedError(owner);
  fs.mkdirSync(path.dirname(paths.siteDir), { recursive: true, mode: 0o700 });
  fs.renameSync(legacy, paths.siteDir);
  fs.mkdirSync(paths.studioDir, { recursive: true, mode: 0o700 });
  for (const name of ['state.json', 'runtime.json', 'exports', 'tmp']) {
    const from = path.join(paths.globalStudioDir, name);
    const to = path.join(paths.studioDir, name);
    if (fs.existsSync(from) && !fs.existsSync(to)) fs.renameSync(from, to);
  }
}

/**
 * Garantiza que exista al menos un sitio. En un proyecto sin `sites/` crea
 * `principal` con la plantilla, la marca y el blueprint actuales, y traslada los
 * datos locales anteriores. Es idempotente.
 */
export function ensureSites(projectRoot: string): string[] {
  if (listSiteSlugs(projectRoot).length === 0) {
    const config = readJson(path.join(projectRoot, 'wordpress', 'studio.config.json'));
    createSiteSources(
      projectRoot,
      { slug: DEFAULT_SITE, name: text(config.themeName, 'Sitio principal') },
      // Conserva la carpeta «studio-theme»: es el tema activo en las bases ya instaladas.
      { themeSlug: TEMPLATE_THEME, keepTemplateTexts: true },
    );
  }
  migrateLegacyData(projectRoot);
  return listSiteSlugs(projectRoot);
}
