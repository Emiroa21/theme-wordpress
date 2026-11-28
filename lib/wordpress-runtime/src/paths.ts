import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Sitio que se crea en un proyecto nuevo (y al migrar la estructura de un solo sitio). */
export const DEFAULT_SITE = 'principal';
/** Carpeta de `wordpress/themes` que sirve de plantilla para los sitios nuevos. */
export const TEMPLATE_THEME = 'studio-theme';

/** Minúsculas, cifras y guiones: nunca permite salir de `sites/` ni de `.local/sites/`. */
const SITE_SLUG = /^[a-z][a-z0-9-]{1,39}$/;
export const isSiteSlug = (value: unknown): value is string => typeof value === 'string' && SITE_SLUG.test(value);

/** Rutas del proyecto para un sitio concreto. Todas absolutas. */
export interface StudioPaths {
  projectRoot: string;
  /** Fuentes compartidas por todos los sitios (plantilla, plugins y runtime). */
  wordpressDir: string;
  themesDir: string;
  pluginsDir: string;
  runtimeScriptsDir: string;
  muPluginsDir: string;
  /** Fuentes versionadas de los sitios. */
  sitesDir: string;
  siteSlug: string;
  /** Carpeta del tema propio del sitio dentro de wp-content/themes. */
  themeSlug: string;
  siteSourceDir: string;
  siteThemeDir: string;
  sitePluginsDir: string;
  /** sites/<slug>/site.json (nombre y marca). */
  configFile: string;
  blueprintFile: string;
  /** Datos locales (ignorados por Git). */
  localDir: string;
  /** .local/studio: datos del estudio comunes a todos los sitios. */
  globalStudioDir: string;
  activeSiteFile: string;
  /** Un único proceso de API por proyecto. */
  apiLockFile: string;
  /** .local/sites/<slug> */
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

function readJsonObject(file: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
    return value !== null && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** Sitio activo guardado, si sigue existiendo. */
export function readActiveSite(projectRoot: string): string | null {
  const slug = readJsonObject(path.join(projectRoot, '.local', 'studio', 'active-site.json'))?.slug;
  return isSiteSlug(slug) && fs.existsSync(path.join(projectRoot, 'sites', slug, 'site.json')) ? slug : null;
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

/** Sin `site`, usa el sitio activo (o el predeterminado). */
export function resolveStudioPaths(projectRoot: string = findProjectRoot(), site?: string): StudioPaths {
  const siteSlug = site ?? readActiveSite(projectRoot) ?? DEFAULT_SITE;
  if (!isSiteSlug(siteSlug)) throw new Error(`Identificador de sitio no válido: «${siteSlug}».`);
  const wordpressDir = path.join(projectRoot, 'wordpress');
  const sitesDir = path.join(projectRoot, 'sites');
  const siteSourceDir = path.join(sitesDir, siteSlug);
  const configFile = path.join(siteSourceDir, 'site.json');
  const declaredTheme = readJsonObject(configFile)?.themeSlug;
  const localDir = path.join(projectRoot, '.local');
  const globalStudioDir = path.join(localDir, 'studio');
  const siteDir = path.join(localDir, 'sites', siteSlug);
  const studioDir = path.join(siteDir, 'studio');
  return {
    projectRoot,
    wordpressDir,
    themesDir: path.join(wordpressDir, 'themes'),
    pluginsDir: path.join(wordpressDir, 'plugins'),
    runtimeScriptsDir: path.join(wordpressDir, 'runtime'),
    muPluginsDir: path.join(wordpressDir, 'runtime', 'mu-plugins'),
    sitesDir,
    siteSlug,
    themeSlug: isSiteSlug(declaredTheme) ? declaredTheme : siteSlug,
    siteSourceDir,
    siteThemeDir: path.join(siteSourceDir, 'theme'),
    sitePluginsDir: path.join(siteSourceDir, 'plugins'),
    configFile,
    blueprintFile: path.join(siteSourceDir, 'blueprint.json'),
    localDir,
    globalStudioDir,
    activeSiteFile: path.join(globalStudioDir, 'active-site.json'),
    apiLockFile: path.join(globalStudioDir, 'api.lock'),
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
