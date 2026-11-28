import fs from 'node:fs';
import path from 'node:path';

import { MAX_SOURCE_FILE_BYTES } from '../constants.js';
import { resolveStudioPaths } from '../paths.js';
import type { FileDiagnostic } from './diagnostics.js';
import { PhpLinter } from './php-linter.js';
import { sourceKind, validateStaticSource } from './validate-source.js';

const IGNORED_DIRS = new Set(['node_modules', 'build', 'vendor', '.git', 'dist']);

export interface CheckReport {
  ok: boolean;
  counts: { php: number; json: number; js: number; html: number };
  diagnostics: FileDiagnostic[];
}

function walk(dir: string, out: string[]): void {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.') && entry.name !== '.') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!IGNORED_DIRS.has(entry.name)) walk(full, out);
    } else if (entry.isFile()) {
      out.push(full);
    }
  }
}

/** Archivos a validar: wordpress/, los sitios (todos o uno) y los PHP propios del runtime. */
export function collectProjectFiles(projectRoot: string, site?: string): string[] {
  const paths = resolveStudioPaths(projectRoot, site);
  const files: string[] = [];
  walk(paths.wordpressDir, files);
  walk(site ? paths.siteSourceDir : paths.sitesDir, files);
  walk(path.join(projectRoot, 'lib', 'wordpress-runtime', 'php'), files);
  return files
    .map((file) => path.relative(projectRoot, file).split(path.sep).join('/'))
    .filter((file) => sourceKind(file) !== 'other')
    .sort();
}

/**
 * wp:check — valida PHP (token_get_all con TOKEN_PARSE sobre PHP.wasm), JSON,
 * theme.json, block.json, marcado de bloques y JS sin abrir la base de datos.
 */
export async function checkProject(
  projectRoot = resolveStudioPaths().projectRoot,
  site?: string,
): Promise<CheckReport> {
  const files = collectProjectFiles(projectRoot, site);
  const diagnostics: FileDiagnostic[] = [];
  const counts = { php: 0, json: 0, js: 0, html: 0 };
  const phpFiles: string[] = [];

  for (const file of files) {
    const kind = sourceKind(file);
    if (kind === 'other') continue;
    counts[kind] += 1;
    const absolute = path.join(projectRoot, file);
    const size = fs.statSync(absolute).size;
    if (size > MAX_SOURCE_FILE_BYTES) {
      diagnostics.push({
        file,
        severity: 'warning',
        source: kind === 'html' ? 'block-markup' : kind,
        message: 'Archivo mayor de 1 MB: no se valida.',
        line: 1,
        column: 1,
      });
      continue;
    }
    const source = fs.readFileSync(absolute, 'utf8');
    if (kind === 'php') phpFiles.push(file);
    for (const d of validateStaticSource(file, source)) diagnostics.push({ file, ...d });
  }

  if (phpFiles.length > 0) {
    const linter = new PhpLinter(projectRoot);
    try {
      const results = await linter.lintFiles(phpFiles);
      for (const [file, list] of results) for (const d of list) diagnostics.push({ file, ...d });
    } finally {
      linter.dispose();
    }
  }

  diagnostics.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
  return { ok: !diagnostics.some((d) => d.severity === 'error'), counts, diagnostics };
}

export function formatCheckReport(report: CheckReport): string {
  const lines = report.diagnostics.map(
    (d) => `${d.severity === 'error' ? '✖' : '⚠'} ${d.file}:${d.line}:${d.column} [${d.source}] ${d.message}`,
  );
  const { php, json, js, html } = report.counts;
  const errors = report.diagnostics.filter((d) => d.severity === 'error').length;
  const warnings = report.diagnostics.length - errors;
  lines.push(
    `${report.ok ? '✔' : '✖'} wp:check — PHP ${php}, JSON ${json}, JS ${js}, HTML ${html} · ${errors} errores, ${warnings} avisos`,
  );
  return lines.join('\n');
}
