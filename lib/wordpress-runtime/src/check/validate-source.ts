import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { maskPhp, validateBlockMarkup } from './block-markup.js';
import type { Diagnostic } from './diagnostics.js';
import { parseJson, validateBlockJson, validateThemeJson } from './json.js';
import type { PhpLinter } from './php-linter.js';

/** Extensiones PHP ausentes (o no garantizadas) en PHP.wasm. */
const UNSUPPORTED_EXTENSIONS: { pattern: RegExp; name: string }[] = [
  { pattern: /\bnew\s+\\?Imagick(Draw|Pixel)?\s*\(/i, name: 'imagick' },
  { pattern: /\bnew\s+\\?Redis(Cluster)?\s*\(/i, name: 'redis' },
  { pattern: /\bnew\s+\\?Memcached?\s*\(/i, name: 'memcached' },
  { pattern: /\bapcu_[a-z_]+\s*\(/i, name: 'apcu' },
  { pattern: /\bpcntl_[a-z_]+\s*\(/i, name: 'pcntl' },
];

/** Archivos donde se permite mysqli directo (importador SQL con PHP CLI nativo). */
const MYSQLI_ALLOWED = /(^|\/)import-studio-sql\.php$/;

export type SourceKind = 'php' | 'json' | 'js' | 'html' | 'other';

export function sourceKind(file: string): SourceKind {
  const ext = path.extname(file).toLowerCase();
  if (ext === '.php') return 'php';
  if (ext === '.json') return 'json';
  if (ext === '.js' || ext === '.mjs' || ext === '.cjs') return 'js';
  if (ext === '.html') return 'html';
  return 'other';
}

/** ¿Es un patrón o plantilla cuyo contenido es marcado de bloques? */
function holdsBlockMarkup(file: string): boolean {
  return /(^|\/)(templates|parts|patterns)\/[^/]+\.(html|php)$/.test(file);
}

function extensionWarnings(file: string, source: string): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  for (const { pattern, name } of UNSUPPORTED_EXTENSIONS) {
    const match = pattern.exec(source);
    if (match) {
      const line = source.slice(0, match.index).split('\n').length;
      diagnostics.push({
        severity: 'warning',
        source: 'php',
        message: `Usa la extensión «${name}», que no está garantizada en PHP.wasm ni en todos los hostings; comprueba extension_loaded() y ofrece alternativa.`,
        line,
        column: 1,
      });
    }
  }
  const mysqli = /\b(new\s+\\?mysqli\s*\(|mysqli_[a-z_]+\s*\()/i.exec(source);
  if (mysqli && !MYSQLI_ALLOWED.test(file)) {
    diagnostics.push({
      severity: 'error',
      source: 'php',
      message: 'mysqli directo solo se permite en import-studio-sql.php; usa $wpdb.',
      line: source.slice(0, mysqli.index).split('\n').length,
      column: 1,
    });
  }
  return diagnostics;
}

/** Comprueba sintaxis JS con `node --check` (no ejecuta el código). */
export function checkJavaScript(source: string, file: string): Diagnostic[] {
  const ext = path.extname(file) || '.js';
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-js-check-'));
  const temp = path.join(dir, `source${ext}`);
  try {
    fs.writeFileSync(temp, source, { mode: 0o600 });
    const result = spawnSync(process.execPath, ['--check', temp], { encoding: 'utf8' });
    if (result.status === 0) return [];
    const stderr = result.stderr ?? '';
    const lineMatch = new RegExp(`${temp.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')}:(\\d+)`).exec(stderr);
    const message = stderr.split('\n').find((l) => /Error:/.test(l))?.trim() ?? 'Error de sintaxis JavaScript.';
    return [
      { severity: 'error', source: 'js', message, line: lineMatch ? Number(lineMatch[1]) : 1, column: 1 },
    ];
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** Reglas que no dependen de PHP: JSON, theme.json, block.json, marcado de bloques, JS. */
export function validateStaticSource(file: string, source: string): Diagnostic[] {
  const kind = sourceKind(file);
  const diagnostics: Diagnostic[] = [];
  const base = path.posix.basename(file);

  if (kind === 'json') {
    const { value, diagnostics: jsonDiagnostics } = parseJson(source);
    diagnostics.push(...jsonDiagnostics);
    if (value !== undefined) {
      if (base === 'theme.json') diagnostics.push(...validateThemeJson(value));
      if (base === 'block.json') diagnostics.push(...validateBlockJson(value));
    }
  }
  if (kind === 'js') diagnostics.push(...checkJavaScript(source, file));
  if (holdsBlockMarkup(file) && (kind === 'html' || kind === 'php')) {
    diagnostics.push(...validateBlockMarkup(kind === 'php' ? maskPhp(source) : source));
  }
  if (kind === 'php') diagnostics.push(...extensionWarnings(file, source));
  return diagnostics;
}

/**
 * Valida un contenido antes de guardarlo (editor del panel y wp:check).
 * Nunca escribe en disco el archivo destino ni ejecuta su código.
 */
export async function validateSource(
  file: string,
  source: string,
  linter: PhpLinter,
): Promise<Diagnostic[]> {
  const diagnostics = validateStaticSource(file, source);
  if (sourceKind(file) === 'php') diagnostics.unshift(...(await linter.lintSource(source)));
  return diagnostics;
}
