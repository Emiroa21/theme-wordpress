import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  type Diagnostic,
  MAX_SOURCE_FILE_BYTES,
  type PhpLinter,
  type StudioPaths,
  validateSource,
} from '@workspace/wordpress-runtime';

import { HttpError } from '../errors.js';
import { writeBatchAtomic } from './fs-atomic.js';
import { IGNORED_NAMES, sourceRootDir } from './project.js';
import type { FileNode, FileTreeList, SaveFileResult, SourceRoot, ValidationResult } from './types.js';

type Language = 'php' | 'json' | 'js' | 'ts' | 'css' | 'html' | 'markdown' | 'text';

const LANGUAGES: Record<string, Language> = {
  '.php': 'php',
  '.json': 'json',
  '.js': 'js',
  '.mjs': 'js',
  '.cjs': 'js',
  '.jsx': 'js',
  '.ts': 'ts',
  '.tsx': 'ts',
  '.css': 'css',
  '.scss': 'css',
  '.html': 'html',
  '.md': 'markdown',
  '.txt': 'text',
  '.svg': 'text',
  '.pot': 'text',
  '.po': 'text',
};

const ROOT_LABELS: Record<SourceRoot, string> = { theme: 'Tema', plugin: 'Plugin' };

export const sha256 = (contents: string | Buffer): string =>
  createHash('sha256').update(contents).digest('hex');

const languageOf = (file: string): Language | undefined => LANGUAGES[path.extname(file).toLowerCase()];

function buildNodes(dir: string, base: string): FileNode[] {
  if (!fs.existsSync(dir)) return [];
  const entries = fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => !entry.name.startsWith('.') && !IGNORED_NAMES.has(entry.name) && !entry.isSymbolicLink())
    .sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name));
  return entries.flatMap((entry): FileNode[] => {
    const full = path.join(dir, entry.name);
    const rel = path.relative(base, full).split(path.sep).join('/');
    if (entry.isDirectory()) {
      return [{ name: entry.name, path: rel, type: 'directory', children: buildNodes(full, base) }];
    }
    if (!entry.isFile()) return [];
    return [{ name: entry.name, path: rel, type: 'file', sizeBytes: fs.statSync(full).size }];
  });
}

export function listSourceTrees(paths: StudioPaths, only?: SourceRoot): FileTreeList {
  const roots: SourceRoot[] = only ? [only] : ['theme', 'plugin'];
  return {
    trees: roots.map((root) => ({
      root,
      label: ROOT_LABELS[root],
      nodes: buildNodes(sourceRootDir(paths, root), sourceRootDir(paths, root)),
    })),
  };
}

const isInside = (parent: string, child: string): boolean =>
  child === parent || child.startsWith(parent.endsWith(path.sep) ? parent : `${parent}${path.sep}`);

/**
 * Resuelve `relative` dentro de la raíz con realpath (sigue enlaces simbólicos)
 * y rechaza cualquier salida de la carpeta del tema o del plugin.
 */
export function resolveInsideRoot(
  paths: StudioPaths,
  root: SourceRoot,
  relative: string,
): { absolute: string; exists: boolean } {
  const segments = relative.split('/');
  if (
    path.isAbsolute(relative) ||
    relative.includes('\\') ||
    segments.some((segment) => segment === '' || segment === '..' || segment === '.' || segment.startsWith('.'))
  ) {
    throw new HttpError(403, 'PATH_OUTSIDE_ROOT', 'Ruta no permitida.');
  }
  const rootDir = sourceRootDir(paths, root);
  if (!fs.existsSync(rootDir)) throw new HttpError(404, 'NOT_FOUND', 'La carpeta de origen no existe.');
  const realRoot = fs.realpathSync(rootDir);
  const candidate = path.resolve(realRoot, ...segments);

  if (fs.existsSync(candidate)) {
    const real = fs.realpathSync(candidate);
    if (!isInside(realRoot, real)) throw new HttpError(403, 'PATH_OUTSIDE_ROOT', 'La ruta sale de la carpeta permitida.');
    return { absolute: real, exists: true };
  }
  const parent = path.dirname(candidate);
  if (!fs.existsSync(parent)) throw new HttpError(404, 'NOT_FOUND', 'La carpeta de destino no existe.');
  const realParent = fs.realpathSync(parent);
  if (!isInside(realRoot, realParent)) {
    throw new HttpError(403, 'PATH_OUTSIDE_ROOT', 'La ruta sale de la carpeta permitida.');
  }
  return { absolute: path.join(realParent, path.basename(candidate)), exists: false };
}

export function readSourceFile(paths: StudioPaths, root: SourceRoot, relative: string) {
  const { absolute, exists } = resolveInsideRoot(paths, root, relative);
  if (!exists || !fs.statSync(absolute).isFile()) throw new HttpError(404, 'NOT_FOUND', 'Archivo no encontrado.');
  const language = languageOf(absolute);
  if (!language) throw new HttpError(400, 'BAD_REQUEST', 'Solo se pueden ver archivos de texto.');
  const size = fs.statSync(absolute).size;
  if (size > MAX_SOURCE_FILE_BYTES) throw new HttpError(413, 'FILE_TOO_LARGE', 'El archivo supera 1 MB.');
  const bytes = fs.readFileSync(absolute);
  return {
    root,
    path: relative,
    content: bytes.toString('utf8'),
    sizeBytes: size,
    sha256: sha256(bytes),
    language,
    editable: true,
  };
}

/** Ruta usada para elegir las reglas de validación (relativa a la raíz, con `/`). */
export async function validateSourceContent(
  linter: PhpLinter,
  relative: string,
  content: string,
): Promise<ValidationResult> {
  if (Buffer.byteLength(content) > MAX_SOURCE_FILE_BYTES) {
    throw new HttpError(413, 'FILE_TOO_LARGE', 'El contenido supera 1 MB.');
  }
  const diagnostics: Diagnostic[] = await validateSource(relative, content, linter);
  return { valid: !diagnostics.some((d) => d.severity === 'error'), diagnostics };
}

export async function validateSourceFile(
  paths: StudioPaths,
  linter: PhpLinter,
  root: SourceRoot,
  relative: string,
  content: string,
): Promise<ValidationResult> {
  resolveInsideRoot(paths, root, relative);
  if (!languageOf(relative)) throw new HttpError(400, 'BAD_REQUEST', 'Tipo de archivo no editable.');
  return validateSourceContent(linter, relative, content);
}

/**
 * Guarda un archivo del tema o plugin: valida (PHP, JSON, theme.json, marcado de
 * bloques, JS) y solo escribe si no hay errores. Escritura atómica; 409 si el
 * archivo cambió desde que se abrió.
 */
export async function saveSourceFile(
  paths: StudioPaths,
  linter: PhpLinter,
  input: { root: SourceRoot; path: string; content: string; expectedSha256?: string | null },
): Promise<SaveFileResult> {
  const { absolute, exists } = resolveInsideRoot(paths, input.root, input.path);
  if (!languageOf(absolute)) throw new HttpError(400, 'BAD_REQUEST', 'Tipo de archivo no editable.');
  if (exists) {
    if (!fs.statSync(absolute).isFile()) throw new HttpError(400, 'BAD_REQUEST', 'La ruta es una carpeta.');
    const current = sha256(fs.readFileSync(absolute));
    if (input.expectedSha256 !== current) {
      throw new HttpError(409, 'FILE_CHANGED', 'El archivo cambió en disco desde que lo abriste. Recárgalo antes de guardar.', {
        currentSha256: current,
      });
    }
  } else if (input.expectedSha256) {
    throw new HttpError(409, 'FILE_CHANGED', 'El archivo ya no existe en disco.');
  }

  const result = await validateSourceContent(linter, input.path, input.content);
  if (!result.valid) {
    throw new HttpError(422, 'VALIDATION_FAILED', 'La validación encontró errores; no se guardó el archivo.', undefined, undefined, {
      diagnostics: result.diagnostics,
    });
  }
  writeBatchAtomic([{ file: absolute, contents: input.content }]);
  return {
    path: input.path,
    sha256: sha256(Buffer.from(input.content, 'utf8')),
    sizeBytes: Buffer.byteLength(input.content),
    diagnostics: result.diagnostics,
  };
}
