import fs from 'node:fs';
import path from 'node:path';
import type { StudioPaths } from '@workspace/wordpress-runtime';

import {
  PLUGIN_SLUG,
  THEME_SLUG,
  pluginDir,
  readHeaderField,
  readTextIfExists,
  themeDir,
  walkFiles,
} from './project.js';
import type { StudioState } from './types.js';

const basenames = (dir: string, ext: string): string[] =>
  fs.existsSync(dir)
    ? fs
        .readdirSync(dir)
        .filter((name) => name.endsWith(ext) && !name.startsWith('.'))
        .map((name) => name.slice(0, -ext.length))
        .sort()
    : [];

export function themeInfo(paths: StudioPaths): StudioState['theme'] {
  const dir = themeDir(paths);
  const style = readTextIfExists(path.join(dir, 'style.css'));
  return {
    slug: THEME_SLUG,
    name: readHeaderField(style, 'Theme Name') ?? THEME_SLUG,
    version: readHeaderField(style, 'Version') ?? '0.0.0',
    fileCount: walkFiles(dir).length,
    templates: basenames(path.join(dir, 'templates'), '.html'),
    parts: basenames(path.join(dir, 'parts'), '.html'),
    patterns: basenames(path.join(dir, 'patterns'), '.php'),
  };
}

export function pluginInfo(paths: StudioPaths): StudioState['plugin'] {
  const dir = pluginDir(paths);
  const main = readTextIfExists(path.join(dir, `${PLUGIN_SLUG}.php`));
  const files = walkFiles(dir);
  const blocks = files
    .filter((file) => path.posix.basename(file) === 'block.json')
    .flatMap((file) => {
      try {
        const name = (JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')) as { name?: unknown }).name;
        return typeof name === 'string' ? [name] : [];
      } catch {
        return [];
      }
    })
    .sort();
  return {
    slug: PLUGIN_SLUG,
    name: readHeaderField(main, 'Plugin Name') ?? PLUGIN_SLUG,
    version: readHeaderField(main, 'Version') ?? '0.0.0',
    fileCount: files.length,
    blocks,
  };
}
