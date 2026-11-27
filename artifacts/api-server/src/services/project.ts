import fs from 'node:fs';
import path from 'node:path';
import type { StudioPaths } from '@workspace/wordpress-runtime';

import type { SourceRoot } from './types.js';

export const THEME_SLUG = 'studio-theme';
export const PLUGIN_SLUG = 'studio-blocks';
export const PUENTE_SLUG = 'puente-sync';

/** Carpetas que nunca se listan, empaquetan ni editan. */
export const IGNORED_NAMES = new Set(['node_modules', '.git', 'build', 'vendor', 'dist']);

export function sourceRootDir(paths: StudioPaths, root: SourceRoot): string {
  return root === 'theme'
    ? path.join(paths.themesDir, THEME_SLUG)
    : path.join(paths.pluginsDir, PLUGIN_SLUG);
}

export const themeDir = (paths: StudioPaths): string => path.join(paths.themesDir, THEME_SLUG);
export const pluginDir = (paths: StudioPaths): string => path.join(paths.pluginsDir, PLUGIN_SLUG);
export const puenteDir = (paths: StudioPaths): string => path.join(paths.pluginsDir, PUENTE_SLUG);

/** Lee una cabecera de WordPress («Theme Name: …», «Version: …»). */
export function readHeaderField(source: string, field: string): string | undefined {
  const escaped = field.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`^[\\s/*#@]*${escaped}:(.*)$`, 'mi').exec(source);
  return match?.[1]?.trim() || undefined;
}

export function readTextIfExists(file: string): string {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

/** Recorre archivos (rutas relativas con `/`) ignorando carpetas generadas y ocultas. */
export function walkFiles(dir: string, base = dir, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || IGNORED_NAMES.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, base, out);
    else if (entry.isFile()) out.push(path.relative(base, full).split(path.sep).join('/'));
  }
  return out.sort();
}

export const today = (): string => new Date().toISOString().slice(0, 10);
