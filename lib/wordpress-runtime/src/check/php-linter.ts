import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createNodeFsMountHandler, loadNodeRuntime } from '@php-wasm/node';
import { PHP } from '@php-wasm/universal';

import { PHP_VERSION } from '../constants.js';
import { SerialQueue } from '../queue.js';
import type { Diagnostic } from './diagnostics.js';

const LINT_SCRIPT = fileURLToPath(new URL('../../php/lint.php', import.meta.url));
const VFS_LINT_SCRIPT = '/internal/studio/lint.php';
const VFS_PROJECT = '/project';
const VFS_SCRATCH = '/tmp/studio-lint';
const MARKER = '@@STUDIO_RESULT@@';

interface LintRow {
  file: string;
  ok: boolean;
  line?: number;
  message?: string;
}

/**
 * Linter de sintaxis PHP sobre PHP.wasm «desnudo»: sin WordPress ni SQLite,
 * de modo que puede usarse aunque el sitio esté arrancando (no toca la base de
 * datos ni la cola del runtime). Sus propias llamadas también se serializan.
 */
export class PhpLinter {
  #php: Promise<PHP> | null = null;
  #queue = new SerialQueue();
  #counter = 0;
  readonly #projectRoot: string;

  constructor(projectRoot: string) {
    this.#projectRoot = projectRoot;
  }

  #instance(): Promise<PHP> {
    this.#php ??= (async () => {
      const runtimeId = await loadNodeRuntime(PHP_VERSION, {
        emscriptenOptions: { processId: process.pid },
      });
      const php = new PHP(runtimeId);
      php.mkdir(VFS_PROJECT);
      await php.mount(VFS_PROJECT, createNodeFsMountHandler(this.#projectRoot));
      php.mkdir(path.posix.dirname(VFS_LINT_SCRIPT));
      php.mkdir(VFS_SCRATCH);
      php.writeFile(VFS_LINT_SCRIPT, fs.readFileSync(LINT_SCRIPT, 'utf8'));
      return php;
    })();
    return this.#php;
  }

  async #run(php: PHP, vfsFiles: string[]): Promise<LintRow[]> {
    const response = await php.run({
      scriptPath: VFS_LINT_SCRIPT,
      env: { STUDIO_LINT_FILES: JSON.stringify(vfsFiles) },
    });
    const text = response.text;
    const index = text.lastIndexOf(MARKER);
    if (index === -1) throw new Error(`El linter PHP no devolvió resultado: ${response.errors.slice(-300)}`);
    return JSON.parse(text.slice(index + MARKER.length)) as LintRow[];
  }

  /** Lint de archivos del proyecto (rutas relativas a la raíz, con `/`). */
  lintFiles(relativeFiles: string[]): Promise<Map<string, Diagnostic[]>> {
    return this.#queue.run('lint files', async () => {
      const php = await this.#instance();
      const rows = await this.#run(
        php,
        relativeFiles.map((file) => `${VFS_PROJECT}/${file}`),
      );
      const result = new Map<string, Diagnostic[]>();
      for (const row of rows) {
        const file = row.file.slice(VFS_PROJECT.length + 1);
        result.set(file, row.ok ? [] : [toDiagnostic(row)]);
      }
      return result;
    });
  }

  /** Lint de un contenido que aún no está en disco (editor del panel). */
  lintSource(source: string): Promise<Diagnostic[]> {
    return this.#queue.run('lint source', async () => {
      const php = await this.#instance();
      this.#counter += 1;
      const file = `${VFS_SCRATCH}/source-${this.#counter}.php`;
      php.writeFile(file, source);
      try {
        const [row] = await this.#run(php, [file]);
        return row && !row.ok ? [toDiagnostic(row)] : [];
      } finally {
        php.unlink(file);
      }
    });
  }

  dispose(): void {
    void this.#php?.then((php) => php.exit()).catch(() => undefined);
    this.#php = null;
  }
}

function toDiagnostic(row: LintRow): Diagnostic {
  return {
    severity: 'error',
    source: 'php',
    message: row.message ?? 'Error de sintaxis PHP.',
    line: Math.max(1, row.line ?? 1),
    column: 1,
  };
}
