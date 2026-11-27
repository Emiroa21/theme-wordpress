import fs from 'node:fs';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { ZipArchive } from 'archiver';

import type { ByteMeter } from './storage.js';

export type ZipEntry =
  | { kind: 'directory'; source: string; prefix: string; distignore?: boolean }
  | { kind: 'file'; source: string; name: string }
  | { kind: 'text'; contents: string; name: string };

const EXCLUDED_SEGMENTS = new Set(['node_modules', '.git']);

/** Excluye node_modules, .git, *.tmp y *.partial del paquete. */
export function isExcludedFromZip(relative: string): boolean {
  const segments = relative.split('/');
  if (segments.some((segment) => EXCLUDED_SEGMENTS.has(segment))) return true;
  return /\.(tmp|partial)$/i.test(relative);
}

/**
 * Reglas de `.distignore` (convención de WordPress): una ruta por línea, relativa a
 * la carpeta del paquete; `#` comenta. `src` excluye la carpeta y todo su contenido,
 * `*.map` excluye por extensión. El propio `.distignore` nunca se empaqueta.
 */
export function readDistignore(directory: string): (relative: string) => boolean {
  const file = path.join(directory, '.distignore');
  const rules = fs.existsSync(file)
    ? fs
        .readFileSync(file, 'utf8')
        .split(/\r?\n/)
        .map((line) => line.trim().replace(/^\/+|\/+$/g, ''))
        .filter((line) => line !== '' && !line.startsWith('#'))
    : [];
  return (relative) => {
    if (relative === '.distignore') return true;
    return rules.some((rule) => {
      if (rule.startsWith('*.')) return relative.endsWith(rule.slice(1));
      return relative === rule || relative.startsWith(`${rule}/`);
    });
  };
}

/**
 * Genera un ZIP (nivel 6) en `target` (creado con 0600, nunca sobrescribe).
 * Un filtro intermedio pasa cada bloque por el medidor de espacio: si se supera
 * un límite, la escritura se aborta y el error se propaga.
 */
export async function writeZip(target: string, entries: ZipEntry[], meter: ByteMeter): Promise<void> {
  const archive = new ZipArchive({ zlib: { level: 6 } });
  const output = fs.createWriteStream(target, { flags: 'wx', mode: 0o600 });
  const counter = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      try {
        meter.add(chunk.length);
        callback(null, chunk);
      } catch (error) {
        callback(error as Error);
      }
    },
  });

  for (const entry of entries) {
    if (entry.kind === 'directory') {
      const ignored = entry.distignore ? readDistignore(entry.source) : () => false;
      const prefix = `${entry.prefix}/`;
      archive.directory(entry.source, entry.prefix, (data) => {
        // archiver entrega el nombre ya con el prefijo de destino.
        const name = data.name.replace(/\\/g, '/');
        const relative = name.startsWith(prefix) ? name.slice(prefix.length) : name;
        return isExcludedFromZip(name) || ignored(relative) ? false : data;
      });
    } else if (entry.kind === 'file') {
      archive.file(entry.source, { name: entry.name });
    } else {
      archive.append(entry.contents, { name: entry.name });
    }
  }

  const done = pipeline(archive, counter, output);
  archive.on('warning', (warning) => archive.emit('error', warning));
  void archive.finalize().catch(() => undefined);
  try {
    await done;
  } catch (error) {
    archive.abort();
    throw error;
  }
}
