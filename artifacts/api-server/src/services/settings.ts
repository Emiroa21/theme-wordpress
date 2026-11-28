import fs from 'node:fs';
import path from 'node:path';
import { UpdateSettingsBody } from '@workspace/api-zod';
import {
  type Diagnostic,
  readSiteManifest,
  type StudioPaths,
  validateThemeJson,
} from '@workspace/wordpress-runtime';

import { HttpError } from '../errors.js';
import { type FileWrite, writeBatchAtomic } from './fs-atomic.js';
import { readHeaderField, readTextIfExists, themeDir } from './project.js';
import type { StudioSettings } from './types.js';

const DEFAULT_SETTINGS: StudioSettings = {
  studioName: 'Theme Studio',
  themeName: 'Studio Theme',
  author: 'Studio',
  description: '',
  accentColor: '#6d5dfc',
};

/** Ajustes actuales: site.json del sitio, con el style.css como respaldo. */
export function readSettings(paths: StudioPaths): StudioSettings {
  const style = readTextIfExists(path.join(themeDir(paths), 'style.css'));
  const fallback: StudioSettings = {
    ...DEFAULT_SETTINGS,
    themeName: readHeaderField(style, 'Theme Name') ?? DEFAULT_SETTINGS.themeName,
    author: readHeaderField(style, 'Author') ?? DEFAULT_SETTINGS.author,
    description: readHeaderField(style, 'Description') ?? DEFAULT_SETTINGS.description,
  };
  try {
    const parsed = UpdateSettingsBody.safeParse(readSiteManifest(paths.projectRoot, paths.siteSlug).settings);
    return parsed.success ? parsed.data : fallback;
  } catch {
    return fallback;
  }
}

/** Valor seguro para una línea de cabecera de style.css. */
const headerValue = (value: string): string =>
  value.replace(/[\r\n]+/g, ' ').replace(/\*\//g, '').trim();

export function updateStyleHeader(source: string, fields: Record<string, string>): string {
  let result = source;
  if (!/\/\*[\s\S]*?\*\//.test(result)) result = `/*\n*/\n${result}`;
  for (const [field, raw] of Object.entries(fields)) {
    const value = headerValue(raw);
    const escaped = field.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const line = new RegExp(`^(\\s*${escaped}:)[^\\n]*$`, 'm');
    if (line.test(result)) {
      result = result.replace(line, (_m, label: string) => `${label} ${value}`);
    } else {
      result = result.replace(/\*\//, `${field}: ${value}\n*/`);
    }
  }
  return result;
}

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** Pone el color de acento en la paleta de theme.json (crea la entrada si falta). */
export function applyAccentColor(themeJson: Json, color: string): Json {
  const next = structuredClone(themeJson);
  const settings = isObject(next.settings) ? next.settings : (next.settings = {});
  const colorSettings = isObject(settings.color) ? settings.color : (settings.color = {});
  const palette = Array.isArray(colorSettings.palette) ? colorSettings.palette : (colorSettings.palette = []);
  const accent = palette.find((entry: unknown) => isObject(entry) && entry.slug === 'accent') as Json | undefined;
  if (accent) accent.color = color;
  else palette.unshift({ slug: 'accent', color, name: 'Acento' });
  return next;
}

/**
 * Escribe la marca en style.css, theme.json y site.json en una sola
 * transacción. Valida theme.json antes; si no es válido, no escribe nada (422).
 */
export function saveSettings(paths: StudioPaths, settings: StudioSettings): StudioSettings {
  const dir = themeDir(paths);
  const styleFile = path.join(dir, 'style.css');
  const themeJsonFile = path.join(dir, 'theme.json');

  let themeJson: Json;
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(themeJsonFile, 'utf8'));
    if (!isObject(parsed)) throw new Error('no es un objeto');
    themeJson = parsed;
  } catch (error) {
    throw new HttpError(422, 'VALIDATION_FAILED', `theme.json actual no es válido: ${(error as Error).message}`, undefined, undefined, {
      diagnostics: [] satisfies Diagnostic[],
    });
  }
  const nextThemeJson = applyAccentColor(themeJson, settings.accentColor);
  const diagnostics = validateThemeJson(nextThemeJson);
  if (diagnostics.some((d) => d.severity === 'error')) {
    throw new HttpError(422, 'VALIDATION_FAILED', 'theme.json resultante no es válido; no se guardó nada.', undefined, undefined, {
      diagnostics,
    });
  }

  const style = updateStyleHeader(readTextIfExists(styleFile), {
    'Theme Name': settings.themeName,
    Author: settings.author,
    Description: settings.description,
  });

  const manifest = {
    ...readSiteManifest(paths.projectRoot, paths.siteSlug),
    settings,
    updatedAt: new Date().toISOString(),
  };
  const writes: FileWrite[] = [
    { file: styleFile, contents: style },
    { file: themeJsonFile, contents: `${JSON.stringify(nextThemeJson, null, 2)}\n` },
    { file: paths.configFile, contents: `${JSON.stringify(manifest, null, 2)}\n` },
  ];
  writeBatchAtomic(writes);
  return settings;
}
