import fs from 'node:fs';
import path from 'node:path';
import { createNodeFsMountHandler, loadNodeRuntime } from '@php-wasm/node';
import type { PHP, PHPRequest, PHPRequestHandler, PHPResponse } from '@php-wasm/universal';
import { bootWordPressAndRequestHandler } from '@wp-playground/wordpress';

import { MAX_RESPONSE_BYTES, PHP_VERSION, RETRY_AFTER_SECONDS } from './constants.js';
import { loadBlueprint, type StudioBlueprint } from './blueprint.js';
import { ensureSqliteIntegrationZip, ensureWordPressZip } from './downloads.js';
import { acquireProcessLock } from './lock.js';
import {
  ensurePrivateDir,
  listSubdirectories,
  resolveStudioPaths,
  type StudioPaths,
} from './paths.js';
import { SerialQueue, type QueueSnapshot } from './queue.js';
import { type RuntimeStatus, writeStatusFile } from './status.js';


const VFS_ROOT = '/wordpress';
const VFS_SCRIPTS = '/internal/studio/runtime';
/** Carpeta de trabajo compartida con Node (parciales de exportación). */
export const VFS_STUDIO_TMP = '/internal/studio/tmp';
const RESULT_MARKER = '@@STUDIO_RESULT@@';

/**
 * Scripts PHP internos permitidos (todos en wordpress/runtime). Ningún endpoint
 * puede ejecutar código PHP enviado por el cliente: solo estos nombres.
 */
export const INTERNAL_SCRIPTS = [
  'seed',
  'secure-admin',
  'info',
  'login',
  'sync-theme',
  'export-sql',
  'content',
] as const;
export type InternalScript = (typeof INTERNAL_SCRIPTS)[number];

export interface RuntimeLogger {
  info(message: string): void;
  warn(message: string): void;
  error(message: string): void;
}

const defaultLogger: RuntimeLogger = {
  info: (m) => console.log(`[wordpress] ${m}`),
  warn: (m) => console.warn(`[wordpress] ${m}`),
  error: (m) => console.error(`[wordpress] ${m}`),
};

export interface WordPressRuntimeOptions {
  /** URL pública del sitio, p. ej. http://localhost:3000/api/wordpress */
  siteUrl: string;
  projectRoot?: string;
  /** Sitio a servir (carpeta de `sites/`); por defecto, el activo. */
  site?: string;
  /** Versión de WordPress a descargar en una instalación nueva (por defecto, la estable). */
  wordpressVersion?: string;
  logger?: RuntimeLogger;
}

/** El runtime aún no acepta peticiones (la API responde 503 + Retry-After). */
export class RuntimeNotReadyError extends Error {
  readonly retryAfterSeconds = RETRY_AFTER_SECONDS;
  constructor(readonly state: RuntimeStatus['state'], detail?: string) {
    super(
      state === 'error'
        ? `WordPress no pudo arrancar: ${detail ?? 'error desconocido'}`
        : 'WordPress todavía está arrancando.',
    );
    this.name = 'RuntimeNotReadyError';
  }
}

export class ResponseTooLargeError extends Error {
  constructor(readonly bytes: number) {
    super(`La respuesta de WordPress supera el máximo de ${MAX_RESPONSE_BYTES} bytes.`);
    this.name = 'ResponseTooLargeError';
  }
}

export class InternalScriptError extends Error {
  constructor(
    readonly script: InternalScript,
    readonly detail: string,
    /** Código de error que el script propone para la API (p. ej. CIRCULAR_REFERENCE). */
    readonly code?: string,
  ) {
    super(`${script}.php: ${detail}`);
    this.name = 'InternalScriptError';
  }
}

export type ScriptResult = Record<string, unknown>;

export class WordPressRuntime {
  readonly paths: StudioPaths;
  readonly siteUrl: string;
  readonly #options: WordPressRuntimeOptions;
  readonly #logger: RuntimeLogger;
  readonly #queue = new SerialQueue();
  #status: RuntimeStatus = { state: 'starting' };
  #startPromise: Promise<void> | null = null;
  #handler: PHPRequestHandler | null = null;
  #php: PHP | null = null;
  #sourcesMounted = false;
  #releaseLock: (() => void) | null = null;
  #listeners = new Set<(status: RuntimeStatus) => void>();

  constructor(options: WordPressRuntimeOptions) {
    this.#options = options;
    this.siteUrl = options.siteUrl.replace(/\/+$/, '');
    this.paths = resolveStudioPaths(options.projectRoot, options.site);
    this.#logger = options.logger ?? defaultLogger;
  }

  getStatus(): RuntimeStatus {
    return { ...this.#status };
  }

  isReady(): boolean {
    return this.#status.state === 'ready';
  }

  queueSnapshot(): QueueSnapshot {
    return this.#queue.snapshot();
  }

  onStatusChange(listener: (status: RuntimeStatus) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /**
   * Arranque no bloqueante e idempotente. Nunca rechaza: si falla, el estado
   * pasa a `error` con el motivo.
   */
  start(): Promise<void> {
    this.#startPromise ??= this.#boot().catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      this.#logger.error(`Arranque fallido: ${message}`);
      this.#setStatus({ ...this.#status, state: 'error', error: message });
      this.#releaseLock?.();
      this.#releaseLock = null;
    });
    return this.#startPromise;
  }

  /** Petición HTTP cruda hacia WordPress, serializada en la cola. */
  async request(request: PHPRequest): Promise<PHPResponse> {
    const handler = this.#requireReady().handler;
    return this.#queue.run(`http ${request.method ?? 'GET'} ${request.url}`, async () => {
      const response = await handler.request(request);
      if (response.bytes.byteLength > MAX_RESPONSE_BYTES) {
        throw new ResponseTooLargeError(response.bytes.byteLength);
      }
      return response;
    });
  }

  /** Ejecuta un script interno de wordpress/runtime dentro de la cola. */
  async runScript(script: InternalScript, args: Record<string, unknown> = {}): Promise<ScriptResult> {
    const php = this.#requireReady().php;
    return this.#queue.run(`script ${script}`, () => this.#runScriptUnqueued(php, script, args));
  }

  /**
   * Sección exclusiva para tareas internas del servidor (copias, exportaciones) que
   * necesitan el sistema de archivos quieto. No se expone por HTTP.
   */
  async exclusive<T>(label: string, task: (php: PHP) => Promise<T>): Promise<T> {
    const php = this.#requireReady().php;
    return this.#queue.run(`exclusive ${label}`, () => task(php));
  }

  /** Espera a que se vacíe la cola, libera PHP y el bloqueo del sitio. */
  async stop(): Promise<void> {
    await this.#startPromise;
    await this.#queue.run('stop', async () => {
      try {
        this.#php?.exit();
      } catch {
        // la instancia ya estaba cerrada
      }
      this.#php = null;
      this.#handler = null;
    });
    this.#writeStatus(new Date().toISOString());
    this.#releaseLock?.();
    this.#releaseLock = null;
  }

  // ---------------------------------------------------------------------------

  #requireReady(): { handler: PHPRequestHandler; php: PHP } {
    if (this.#status.state !== 'ready' || !this.#handler || !this.#php) {
      throw new RuntimeNotReadyError(this.#status.state, this.#status.error);
    }
    return { handler: this.#handler, php: this.#php };
  }

  async #boot(): Promise<void> {
    const { paths } = this;
    const startedAt = new Date().toISOString();
    this.#status = { state: 'starting', startedAt };

    ensurePrivateDir(paths.siteDir);
    ensurePrivateDir(paths.studioDir);
    // Primero el bloqueo: un proceso que no es dueño del sitio nunca escribe su estado.
    this.#releaseLock = acquireProcessLock(paths.lockFile);
    this.#setStatus({ state: 'starting', startedAt });
    fs.mkdirSync(paths.htdocsDir, { recursive: true, mode: 0o700 });

    const blueprint = loadBlueprint(paths.blueprintFile);
    const freshInstall = fs.readdirSync(paths.htdocsDir).length === 0;

    let wordPressZip: File | undefined;
    if (freshInstall) {
      this.#logger.info('Instalación nueva: preparando el núcleo de WordPress…');
      const core = await ensureWordPressZip(paths.cacheDir, this.#options.wordpressVersion);
      wordPressZip = new File([fs.readFileSync(core.path)], path.basename(core.path));
    }
    const sqlite = await ensureSqliteIntegrationZip(paths.cacheDir);

    const handler = await bootWordPressAndRequestHandler({
      siteUrl: this.siteUrl,
      phpVersion: PHP_VERSION,
      maxPhpInstances: 1,
      cookieStore: false,
      createPhpRuntime: () =>
        loadNodeRuntime(PHP_VERSION, { emscriptenOptions: { processId: process.pid } }),
      onPHPInstanceCreated: async (php) => {
        await this.#mount(php, VFS_ROOT, paths.htdocsDir);
        if (this.#sourcesMounted) await this.#mountSources(php);
      },
      wordpressInstallMode: freshInstall
        ? 'download-and-install'
        : 'install-from-existing-files-if-needed',
      wordPressZip,
      sqliteIntegrationPluginZip: new File([fs.readFileSync(sqlite.path)], 'sqlite.zip'),
      createFiles: this.#platformFiles(),
      constants: {
        DISABLE_WP_CRON: true,
        // Permite a los plugins saber que corren en el estudio (p. ej. no importar temas sobre montajes en vivo).
        STUDIO_RUNTIME: true,
        // Sin cachés de patrones ni de theme.json: los archivos nuevos se ven al recargar.
        WP_DEVELOPMENT_MODE: 'theme',
        WP_DEBUG: false,
        AUTOMATIC_UPDATER_DISABLED: true,
        WP_AUTO_UPDATE_CORE: false,
        DISALLOW_FILE_MODS: false,
      },
      phpIniEntries: {
        memory_limit: '256M',
        upload_max_filesize: '64M',
        post_max_size: '64M',
        max_execution_time: '0',
      },
      onProgress: (caption) => this.#logger.info(caption),
    });

    const php = await handler.getPrimaryPhp();
    await this.#mountSources(php);
    this.#sourcesMounted = true;

    // Antes de aceptar tráfico: contraseña de admin aleatoria (generada dentro de PHP,
    // nunca sale de él) y semilla/blueprint.
    await this.#runScriptUnqueued(php, 'secure-admin', {});
    const seed = await this.#runScriptUnqueued(php, 'seed', { blueprint, theme: paths.themeSlug });
    if (seed.seeded) this.#logger.info('Sitio inicializado con el blueprint.');
    for (const warning of Array.isArray(seed.warnings) ? seed.warnings : []) {
      this.#logger.warn(`Blueprint: ${String(warning)}`);
    }
    const info = await this.#runScriptUnqueued(php, 'info', {});

    this.#handler = handler;
    this.#php = php;
    this.#setStatus({
      state: 'ready',
      startedAt: this.#status.startedAt,
      phpVersion: String(info.php ?? PHP_VERSION),
      wordpressVersion: String(info.wordpress ?? ''),
    });
    this.#logger.info(`WordPress ${String(info.wordpress)} listo en ${this.siteUrl}`);
  }

  /** mu-plugins de plataforma (no se copian al sitio): wordpress/runtime/mu-plugins. */
  #platformFiles(): Record<string, string> {
    const files: Record<string, string> = {};
    if (!fs.existsSync(this.paths.muPluginsDir)) return files;
    for (const name of fs.readdirSync(this.paths.muPluginsDir)) {
      if (!name.endsWith('.php')) continue;
      files[`/internal/shared/mu-plugins/${name}`] = fs.readFileSync(
        path.join(this.paths.muPluginsDir, name),
        'utf8',
      );
    }
    return files;
  }

  /** Monta en vivo temas, plugins y scripts internos del repositorio. */
  async #mountSources(php: PHP): Promise<void> {
    const { paths } = this;
    // Solo el tema propio del sitio: wordpress/themes es la plantilla de los sitios nuevos.
    if (fs.existsSync(paths.siteThemeDir)) {
      await this.#mount(php, `${VFS_ROOT}/wp-content/themes/${paths.themeSlug}`, paths.siteThemeDir);
    }
    // Plugins compartidos y, después, los propios del sitio (que no pueden suplantarlos).
    const shared = listSubdirectories(paths.pluginsDir);
    for (const plugin of shared) {
      await this.#mount(php, `${VFS_ROOT}/wp-content/plugins/${plugin}`, path.join(paths.pluginsDir, plugin));
    }
    for (const plugin of listSubdirectories(paths.sitePluginsDir)) {
      if (shared.includes(plugin)) {
        this.#logger.warn(`Plugin «${plugin}» del sitio ignorado: ya existe un plugin compartido con ese nombre.`);
        continue;
      }
      await this.#mount(php, `${VFS_ROOT}/wp-content/plugins/${plugin}`, path.join(paths.sitePluginsDir, plugin));
    }
    await this.#mount(php, VFS_SCRIPTS, paths.runtimeScriptsDir);
    ensurePrivateDir(paths.studioTmpDir);
    await this.#mount(php, VFS_STUDIO_TMP, paths.studioTmpDir);
  }

  async #mount(php: PHP, vfsPath: string, hostPath: string): Promise<void> {
    if (!php.isDir(vfsPath)) php.mkdir(vfsPath);
    await php.mount(vfsPath, createNodeFsMountHandler(hostPath));
  }

  async #runScriptUnqueued(
    php: PHP,
    script: InternalScript,
    args: Record<string, unknown>,
  ): Promise<ScriptResult> {
    if (!INTERNAL_SCRIPTS.includes(script)) {
      throw new InternalScriptError(script, 'script no permitido');
    }
    const response = await php.run({
      scriptPath: `${VFS_SCRIPTS}/${script}.php`,
      env: { STUDIO_ARGS: JSON.stringify(args), STUDIO_WP_ROOT: VFS_ROOT },
    });
    const text = response.text;
    const index = text.lastIndexOf(RESULT_MARKER);
    if (index === -1) {
      const detail = (response.errors || text).trim().slice(-500) || `código de salida ${response.exitCode}`;
      throw new InternalScriptError(script, `sin resultado (${detail})`);
    }
    let result: ScriptResult & { ok?: boolean; error?: string; code?: string };
    try {
      result = JSON.parse(text.slice(index + RESULT_MARKER.length)) as typeof result;
    } catch {
      throw new InternalScriptError(script, 'resultado JSON inválido');
    }
    if (result.ok !== true || response.exitCode !== 0) {
      throw new InternalScriptError(
        script,
        result.error ?? `código de salida ${response.exitCode}`,
        result.code || undefined,
      );
    }
    return result;
  }

  #setStatus(status: RuntimeStatus): void {
    this.#status = status;
    this.#writeStatus();
    for (const listener of this.#listeners) listener(this.getStatus());
  }

  #writeStatus(stoppedAt?: string): void {
    // Solo el proceso dueño del bloqueo publica el estado del sitio (pnpm wp:status).
    if (!this.#releaseLock) return;
    try {
      writeStatusFile(this.paths.statusFile, {
        ...this.#status,
        pid: process.pid,
        siteUrl: this.siteUrl,
        updatedAt: new Date().toISOString(),
        ...(stoppedAt ? { stoppedAt } : {}),
      });
    } catch (error) {
      this.#logger.warn(`No se pudo escribir el estado: ${(error as Error).message}`);
    }
  }
}

/** Atajo: crea el runtime y arranca sin bloquear. */
export function startWordPress(options: WordPressRuntimeOptions): WordPressRuntime {
  const runtime = new WordPressRuntime(options);
  void runtime.start();
  return runtime;
}

export type { StudioBlueprint };
