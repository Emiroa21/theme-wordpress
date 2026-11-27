import fs from 'node:fs';
import path from 'node:path';
import {
  type StudioPaths,
  validateBlockMarkup,
  validateThemeJson,
} from '@workspace/wordpress-runtime';

import { HttpError } from '../errors.js';
import { type FileWrite, writeBatchAtomic } from './fs-atomic.js';
import { themeDir } from './project.js';
import type { StudioRuntime, SyncResult } from './types.js';

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const SLUG = /^[a-z0-9][a-z0-9_-]*$/;
const ORIGIN_KEYS = ['theme', 'custom', 'default'];

interface SyncEntry {
  slug: string;
  title?: string;
  content: string;
  area?: string;
  custom?: boolean;
}

interface SyncReadResult {
  templates?: SyncEntry[];
  parts?: SyncEntry[];
  globalStyles?: { settings?: Json; styles?: Json } | null;
  globalStylesId?: number;
  ids?: number[];
  warnings?: string[];
}

/** Une listas de presets por `slug` (el último gana) manteniendo el orden. */
function mergePresetLists(...lists: unknown[][]): unknown[] {
  const result: unknown[] = [];
  const index = new Map<string, number>();
  for (const item of lists.flat()) {
    const slug = isObject(item) && typeof item.slug === 'string' ? item.slug : null;
    if (slug !== null && index.has(slug)) result[index.get(slug)!] = item;
    else {
      if (slug !== null) index.set(slug, result.length);
      result.push(item);
    }
  }
  return result;
}

/**
 * Funde los estilos globales del usuario (formato de wp_global_styles, con
 * presets por origen `theme`/`custom`) sobre theme.json del tema.
 */
export function mergeUserThemeJson(base: unknown, user: unknown): unknown {
  if (!isObject(user)) return user === undefined ? base : user;
  const keys = Object.keys(user);
  if (keys.length > 0 && keys.every((key) => ORIGIN_KEYS.includes(key))) {
    const fromTheme = Array.isArray(user.theme) ? user.theme : Array.isArray(base) ? base : [];
    const custom = Array.isArray(user.custom) ? user.custom : [];
    return mergePresetLists(fromTheme, custom);
  }
  const result: Json = isObject(base) ? { ...base } : {};
  for (const [key, value] of Object.entries(user)) {
    if (key === 'isGlobalStylesUserThemeJSON' || key === 'version') continue;
    result[key] = mergeUserThemeJson(result[key], value);
  }
  return result;
}

function validateEntries(kind: string, entries: SyncEntry[]): string[] {
  const problems: string[] = [];
  for (const entry of entries) {
    if (!SLUG.test(entry.slug)) problems.push(`${kind} «${entry.slug}»: slug inválido`);
    for (const d of validateBlockMarkup(entry.content)) {
      if (d.severity === 'error') problems.push(`${kind}/${entry.slug}.html:${d.line}: ${d.message}`);
    }
  }
  return problems;
}

/**
 * Sincronizar tema: lee los overrides del Editor del sitio, los escribe en
 * templates/, parts/ y theme.json en una sola transacción y, solo si todo se
 * escribió, borra esos overrides para que los archivos sean la fuente de verdad.
 */
export async function syncTheme(runtime: StudioRuntime, paths: StudioPaths): Promise<SyncResult> {
  const data = (await runtime.runScript('sync-theme', { mode: 'read' })) as SyncReadResult;
  const templates = data.templates ?? [];
  const parts = data.parts ?? [];
  const warnings = [...(data.warnings ?? [])];

  const problems = [...validateEntries('templates', templates), ...validateEntries('parts', parts)];
  if (problems.length > 0) {
    throw new HttpError(500, 'SYNC_FAILED', 'El marcado exportado del Editor no es válido; no se escribió nada.', {
      problems,
    });
  }

  const dir = themeDir(paths);
  const writes: FileWrite[] = [
    ...templates.map((t) => ({ file: path.join(dir, 'templates', `${t.slug}.html`), contents: t.content })),
    ...parts.map((p) => ({ file: path.join(dir, 'parts', `${p.slug}.html`), contents: p.content })),
  ];

  // theme.json: estilos globales + declaración de partes y plantillas personalizadas nuevas.
  const themeJsonFile = path.join(dir, 'theme.json');
  const original = JSON.parse(fs.readFileSync(themeJsonFile, 'utf8')) as Json;
  let themeJson: Json = structuredClone(original);
  const globalStyles = data.globalStyles ?? null;
  if (globalStyles) {
    themeJson = mergeUserThemeJson(themeJson, {
      settings: globalStyles.settings ?? {},
      styles: globalStyles.styles ?? {},
    }) as Json;
  }
  const declaredParts = Array.isArray(themeJson.templateParts) ? [...themeJson.templateParts] : [];
  for (const part of parts) {
    if (!declaredParts.some((p) => isObject(p) && p.name === part.slug)) {
      declaredParts.push({ name: part.slug, title: part.title || part.slug, area: part.area ?? 'uncategorized' });
    }
  }
  if (declaredParts.length > 0) themeJson.templateParts = declaredParts;
  const customTemplates = Array.isArray(themeJson.customTemplates) ? [...themeJson.customTemplates] : [];
  for (const template of templates.filter((t) => t.custom)) {
    if (!customTemplates.some((t) => isObject(t) && t.name === template.slug)) {
      customTemplates.push({ name: template.slug, title: template.title || template.slug });
    }
  }
  if (customTemplates.length > 0) themeJson.customTemplates = customTemplates;

  if (JSON.stringify(themeJson) !== JSON.stringify(original)) {
    const errors = validateThemeJson(themeJson).filter((d) => d.severity === 'error');
    if (errors.length > 0) {
      throw new HttpError(500, 'SYNC_FAILED', 'theme.json resultante no es válido; no se escribió nada.', {
        problems: errors.map((d) => d.message),
      });
    }
    writes.push({ file: themeJsonFile, contents: `${JSON.stringify(themeJson, null, 2)}\n` });
  }

  if (writes.length > 0) writeBatchAtomic(writes);

  const ids = data.ids ?? [];
  if (ids.length > 0 || globalStyles) {
    await runtime.runScript('sync-theme', {
      mode: 'clear',
      ids,
      globalStylesId: globalStyles ? (data.globalStylesId ?? 0) : 0,
    });
  }

  return {
    templates: templates.map((t) => t.slug),
    parts: parts.map((p) => p.slug),
    globalStyles: Boolean(globalStyles),
    warnings,
  };
}
