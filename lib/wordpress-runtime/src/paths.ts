import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Rutas del proyecto que usa el runtime. Todas absolutas. */
export interface StudioPaths {
  projectRoot: string;
  /** Fuentes versionadas. */
  wordpressDir: string;
  themesDir: string;
  pluginsDir: string;
  runtimeScriptsDir: string;
  muPluginsDir: string;
  configFile: string;
  blueprintFile: string;
  /** Datos locales (ignorados por Git). */
  localDir: string;
  siteDir: string;
  htdocsDir: string;
  studioDir: string;
  cacheDir: string;
  /** Exportaciones terminadas (0700). */
  exportsDir: string;
  /** Parciales y copias temporales; montado en PHP como /internal/studio/tmp. */
  studioTmpDir: string;
  lockFile: string;
  statusFile: string;
}

/** Busca la raíz del monorepo (carpeta con pnpm-workspace.yaml) desde `start`. */
export function findProjectRoot(
  start: string = path.dirname(fileURLToPath(import.meta.url)),
): string {
  const fromEnv = process.env.STUDIO_PROJECT_ROOT;
  if (fromEnv) return path.resolve(fromEnv);
  let dir = path.resolve(start);
  for (;;) {
    if (fs.existsSync(path.join(dir, 'pnpm-workspace.yaml'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) {
      throw new Error('No se encontró la raíz del proyecto (pnpm-workspace.yaml).');
    }
    dir = parent;
  }
}

export function resolveStudioPaths(projectRoot: string = findProjectRoot()): StudioPaths {
  const wordpressDir = path.join(projectRoot, 'wordpress');
  const localDir = path.join(projectRoot, '.local');
  const siteDir = path.join(localDir, 'wordpress-site');
  const studioDir = path.join(localDir, 'studio');
  return {
    projectRoot,
    wordpressDir,
    themesDir: path.join(wordpressDir, 'themes'),
    pluginsDir: path.join(wordpressDir, 'plugins'),
    runtimeScriptsDir: path.join(wordpressDir, 'runtime'),
    muPluginsDir: path.join(wordpressDir, 'runtime', 'mu-plugins'),
    configFile: path.join(wordpressDir, 'studio.config.json'),
    blueprintFile: path.join(wordpressDir, 'studio.blueprint.json'),
    localDir,
    siteDir,
    htdocsDir: path.join(siteDir, 'htdocs'),
    studioDir,
    cacheDir: path.join(localDir, 'cache'),
    exportsDir: path.join(studioDir, 'exports'),
    studioTmpDir: path.join(studioDir, 'tmp'),
    lockFile: path.join(siteDir, 'runtime.lock'),
    statusFile: path.join(studioDir, 'runtime.json'),
  };
}

/** Subcarpetas directas (sin ocultas) de `dir`; vacío si no existe. */
export function listSubdirectories(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
    .map((entry) => entry.name)
    .sort();
}

/** Crea una carpeta privada (0700). */
export function ensurePrivateDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
}

/** Escribe un archivo de forma atómica: `<file>.partial` (0600) → rename. */
export function writeFileAtomic(file: string, contents: string | Uint8Array): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const partial = `${file}.partial`;
  try {
    fs.writeFileSync(partial, contents, { mode: 0o600 });
    fs.renameSync(partial, file);
  } catch (error) {
    fs.rmSync(partial, { force: true });
    throw error;
  }
}
