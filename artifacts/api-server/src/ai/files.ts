/**
 * Acceso de los agentes a los archivos del sitio. Solo pueden escribir dentro del
 * tema del sitio activo, con extensiones permitidas, contenido validado y, en PHP,
 * únicamente patrones sin lógica: el código generado por la IA nunca se ejecuta.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { PhpLinter, SerialQueue, StudioPaths } from '@workspace/wordpress-runtime';

import { HttpError } from '../errors.js';
import { writeBatchAtomic } from '../services/fs-atomic.js';
import { readSettings, saveSettings } from '../services/settings.js';
import { sha256, validateSourceContent } from '../services/source-files.js';
import type { StudioSettings } from '../services/types.js';
import type { AiFileDiff, AiUndoResult, StoredChange } from './types.js';

const WRITABLE = new Set(['.html', '.php', '.json', '.css', '.js', '.md']);
// Sin punto final: Windows lo ignora y «style.css.» sería «style.css».
const SEGMENT = /^[A-Za-z0-9_-](?:[A-Za-z0-9._-]*[A-Za-z0-9_-])?$/;
const PROTECTED = new Set(['style.css', 'theme.json', 'functions.php', 'templates/index.html']);

const HEADER = /^<\?php\s*\/\*\*(?:(?!\*\/)[\s\S])*\*\/\s*(?:defined\(\s*'ABSPATH'\s*\)\s*\|\|\s*exit\s*;\s*)?\?>/;
const STRING = String.raw`'(?:[^'\\]|\\[\s\S])*'`;
const ALLOWED_PHP = [
  new RegExp(String.raw`<\?php\s+(?:esc_html_e|esc_attr_e)\(\s*${STRING}\s*,\s*'[a-z0-9-]+'\s*\)\s*;?\s*\?>`, 'g'),
  /<\?php\s+echo\s+esc_url\(\s*get_theme_file_uri\(\s*'[A-Za-z0-9_./-]*'\s*\)\s*\)\s*;?\s*\?>/g,
];

/**
 * Un patrón de la IA solo puede llevar su cabecera y llamadas fijas de traducción
 * o de URL de recursos. Cualquier otra apertura de PHP se rechaza.
 */
export function isSafePattern(source: string): boolean {
  const header = HEADER.exec(source);
  if (!header) return false;
  let rest = source.slice(header[0].length);
  // El hueco evita que los trozos que quedan se junten formando una apertura falsa.
  for (const allowed of ALLOWED_PHP) rest = rest.replace(allowed, ' ');
  return !rest.includes('<?');
}

export interface ChangeLog {
  /** Registra el contenido anterior (solo la primera vez) y el resultado. */
  record(path: string, before: string | null, after: string | null): void;
}

const readIfExists = (file: string): string | null => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null);

/** Ruta absoluta dentro del tema del sitio, sin salidas ni enlaces simbólicos. */
export function resolveThemeTarget(paths: StudioPaths, relative: string): string {
  const segments = relative.split('/');
  if (!segments.every((segment) => SEGMENT.test(segment))) {
    throw new HttpError(403, 'PATH_OUTSIDE_ROOT', `Ruta no permitida: «${relative}».`);
  }
  let current = fs.realpathSync(paths.siteThemeDir);
  for (const segment of segments) {
    current = path.join(current, segment);
    if (fs.lstatSync(current, { throwIfNoEntry: false })?.isSymbolicLink()) {
      throw new HttpError(403, 'PATH_OUTSIDE_ROOT', 'No se permiten enlaces simbólicos.');
    }
  }
  return current;
}

export class AgentFiles {
  constructor(
    private readonly deps: {
      paths: StudioPaths;
      linter: PhpLinter;
      /** Cola de escrituras de la API. */
      writes: SerialQueue;
      changes: ChangeLog;
      signal: AbortSignal;
    },
  ) {}

  async write(relative: string, content: string): Promise<string> {
    const { paths, linter, writes, changes, signal } = this.deps;
    const target = resolveThemeTarget(paths, relative);
    const extension = path.extname(relative).toLowerCase();
    if (!WRITABLE.has(extension)) {
      throw new Error(`Extensión no permitida. Usa: ${[...WRITABLE].join(', ')}.`);
    }
    if (extension === '.php') {
      if (!/^patterns\/[A-Za-z0-9_-]+\.php$/.test(relative)) {
        throw new Error('El único PHP que puedes escribir son patrones en patterns/<nombre>.php.');
      }
      if (!isSafePattern(content)) {
        throw new Error(
          'Patrón rechazado: debe empezar con «<?php /** cabecera */ ?>» y solo puede usar ' +
            "<?php esc_html_e( 'texto', 'dominio' ); ?>, <?php esc_attr_e( 'texto', 'dominio' ); ?> y " +
            "<?php echo esc_url( get_theme_file_uri( 'ruta' ) ); ?>. Sin variables, bucles ni otras funciones.",
        );
      }
    }
    const result = await validateSourceContent(linter, relative, content);
    if (!result.valid) {
      const list = result.diagnostics.map((d) => `${d.line}:${d.column} [${d.source}] ${d.message}`).join('\n');
      throw new Error(`No se guardó «${relative}» porque tiene errores:\n${list}`);
    }
    return writes.run(`ai write ${relative}`, async () => {
      signal.throwIfAborted();
      const before = readIfExists(target);
      changes.record(`theme/${relative}`, before, content);
      writeBatchAtomic([{ file: target, contents: content }]);
      const warnings = result.diagnostics.map((d) => `aviso ${d.line}: ${d.message}`);
      return [`${before === null ? 'Creado' : 'Guardado'} ${relative}.`, ...warnings].join('\n');
    });
  }

  async remove(relative: string): Promise<string> {
    const { paths, writes, changes, signal } = this.deps;
    const target = resolveThemeTarget(paths, relative);
    // En minúsculas: en Windows y macOS «Style.css» es el mismo archivo.
    if (PROTECTED.has(relative.toLowerCase())) throw new Error(`«${relative}» es imprescindible y no se puede borrar.`);
    return writes.run(`ai delete ${relative}`, async () => {
      signal.throwIfAborted();
      if (!fs.existsSync(target) || !fs.statSync(target).isFile()) throw new Error('Archivo no encontrado.');
      changes.record(`theme/${relative}`, fs.readFileSync(target, 'utf8'), null);
      fs.rmSync(target);
      return `Borrado ${relative}.`;
    });
  }

  /** Marca del sitio: style.css, theme.json y site.json a la vez. */
  async updateBrand(patch: Partial<StudioSettings>): Promise<string> {
    const { paths, writes, changes, signal } = this.deps;
    return writes.run('ai brand', async () => {
      signal.throwIfAborted();
      const files = ['theme/style.css', 'theme/theme.json', 'site.json'];
      const before = files.map((file) => readIfExists(path.join(paths.siteSourceDir, file)));
      const settings = saveSettings(paths, { ...readSettings(paths), ...patch });
      files.forEach((file, i) => changes.record(file, before[i]!, readIfExists(path.join(paths.siteSourceDir, file))));
      return `Marca actualizada: ${JSON.stringify(settings)}`;
    });
  }
}

const changeFile = (paths: StudioPaths, change: string): string =>
  change === 'site.json' ? paths.configFile : resolveThemeTarget(paths, change.replace(/^theme\//, ''));

/** Antes y ahora de un archivo cambiado por una ejecución. */
export function diffChange(paths: StudioPaths, change: StoredChange): AiFileDiff {
  const current = readIfExists(changeFile(paths, change.path));
  return {
    path: change.path,
    before: change.before,
    current,
    changedSince: (current === null ? null : sha256(current)) !== change.afterSha,
  };
}

/**
 * Restaura los archivos de una ejecución. Lo modificado después (por ti u otra
 * ejecución) se conserva y se informa.
 */
export function undoChanges(paths: StudioPaths, changes: StoredChange[]): AiUndoResult {
  const restored: string[] = [];
  const skipped: string[] = [];
  for (const change of [...changes].reverse()) {
    const file = changeFile(paths, change.path);
    const current = readIfExists(file);
    const currentSha = current === null ? null : sha256(current);
    if (currentSha !== change.afterSha) {
      skipped.push(change.path);
      continue;
    }
    if (change.before === null) fs.rmSync(file, { force: true });
    else writeBatchAtomic([{ file, contents: change.before }]);
    restored.push(change.path);
  }
  return { restored, skipped };
}
