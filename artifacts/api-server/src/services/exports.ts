import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ensurePrivateDir, type StudioPaths } from '@workspace/wordpress-runtime';

import { HttpError } from '../errors.js';
import { pluginDir, PLUGIN_SLUG, puenteDir, PUENTE_SLUG, THEME_SLUG, themeDir, today } from './project.js';
import type { StateStore, StoredExport } from './state-store.js';
import { copyDirectoryMetered, type StorageGuard } from './storage.js';
import type { ExportRecord, ExportType, SqlTarget, StudioRuntime } from './types.js';
import { writeZip, type ZipEntry } from './zip.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const PRIVATE_TYPES: ExportType[] = ['backup', 'sql'];
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const TYPE_LABELS: Record<ExportType, string> = {
  theme: 'tema',
  plugin: 'plugin',
  puente: 'Puente Sync',
  backup: 'copia del CMS',
  sql: 'SQL',
};

const BACKUP_README = `COPIA PRIVADA DEL ESTUDIO
=========================

Contiene el núcleo de WordPress, la base SQLite (usuarios y hashes de
contraseñas incluidos), los medios subidos y las fuentes del tema y los plugins.

- NO la compartas ni la subas a repositorios públicos.
- No es una migración a MySQL: para eso usa la exportación SQL o Puente Sync.
- Sirve para restaurar el entorno de desarrollo del estudio.
`;

export interface ExportManagerDeps {
  paths: StudioPaths;
  store: StateStore;
  storage: StorageGuard;
  runtime: StudioRuntime;
  /** Sincroniza el Editor con los archivos antes de exportar el tema. */
  syncTheme: () => Promise<unknown>;
}

/**
 * Exportaciones: genera cada paquete como parcial privado y solo lo publica
 * (rename) si todo fue bien; si algo falla, borra únicamente lo incompleto.
 */
export class ExportManager {
  readonly #deps: ExportManagerDeps;
  readonly #pins = new Map<string, number>();

  constructor(deps: ExportManagerDeps) {
    this.#deps = deps;
  }

  /** Al arrancar: limpia parciales huérfanos y concilia registros con archivos. */
  init(): void {
    const { paths, store } = this.#deps;
    ensurePrivateDir(paths.exportsDir);
    ensurePrivateDir(paths.studioTmpDir);
    for (const name of fs.readdirSync(paths.studioTmpDir)) {
      fs.rmSync(path.join(paths.studioTmpDir, name), { recursive: true, force: true });
    }
    for (const name of fs.readdirSync(paths.exportsDir)) {
      if (name.endsWith('.partial')) fs.rmSync(path.join(paths.exportsDir, name), { force: true });
    }
    const known = new Set(store.get().exports.map((e) => e.storedName));
    for (const name of fs.readdirSync(paths.exportsDir)) {
      if (!known.has(name)) fs.rmSync(path.join(paths.exportsDir, name), { force: true });
    }
    store.update((draft) => {
      draft.exports = draft.exports.filter((e) => fs.existsSync(path.join(paths.exportsDir, e.storedName)));
    });
  }

  list(): ExportRecord[] {
    return this.#deps.store.get().exports.map((record) => this.#toRecord(record));
  }

  #toRecord(stored: StoredExport): ExportRecord {
    const { storedName: _stored, ...record } = stored;
    return { ...record, inUse: (this.#pins.get(stored.id) ?? 0) > 0 };
  }

  find(id: string): { record: StoredExport; file: string } {
    if (!ID.test(id)) throw new HttpError(404, 'NOT_FOUND', 'Exportación no encontrada.');
    const record = this.#deps.store.get().exports.find((e) => e.id === id);
    const file = record ? path.join(this.#deps.paths.exportsDir, record.storedName) : '';
    if (!record || !fs.existsSync(file)) throw new HttpError(404, 'NOT_FOUND', 'Exportación no encontrada.');
    return { record, file };
  }

  /** Fija una exportación mientras se descarga; devuelve la función que la libera. */
  pin(id: string): () => void {
    this.#pins.set(id, (this.#pins.get(id) ?? 0) + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const count = (this.#pins.get(id) ?? 1) - 1;
      if (count <= 0) this.#pins.delete(id);
      else this.#pins.set(id, count);
    };
  }

  isPinned(id: string): boolean {
    return (this.#pins.get(id) ?? 0) > 0;
  }

  delete(id: string): void {
    const { record, file } = this.find(id);
    if (this.isPinned(id)) {
      throw new HttpError(409, 'EXPORT_IN_USE', 'La exportación se está descargando; inténtalo cuando termine.');
    }
    fs.rmSync(file, { force: true });
    this.#deps.store.update((draft) => {
      draft.exports = draft.exports.filter((e) => e.id !== id);
    });
    this.#deps.store.addActivity('delete', `Exportación borrada (${record.fileName})`);
  }

  /**
   * Borra copias privadas caducadas que no estén en uso. Solo se llama de forma
   * programada o tras una exportación correcta: un error de capacidad nunca la dispara.
   */
  runRetention(now = Date.now()): string[] {
    const removed: string[] = [];
    for (const record of this.#deps.store.get().exports) {
      if (!record.expiresAt || Date.parse(record.expiresAt) > now || this.isPinned(record.id)) continue;
      fs.rmSync(path.join(this.#deps.paths.exportsDir, record.storedName), { force: true });
      removed.push(record.id);
    }
    if (removed.length > 0) {
      this.#deps.store.update((draft) => {
        draft.exports = draft.exports.filter((e) => !removed.includes(e.id));
      });
      this.#deps.store.addActivity('delete', `Retención: ${removed.length} copia(s) caducada(s) eliminada(s)`);
    }
    return removed;
  }

  async create(type: ExportType, sqlTarget: SqlTarget = 'mysql84'): Promise<ExportRecord> {
    const { paths, store } = this.#deps;
    ensurePrivateDir(paths.exportsDir);
    ensurePrivateDir(paths.studioTmpDir);
    const id = randomUUID();
    const extension = type === 'sql' ? 'sql' : 'zip';
    const storedName = `${id}.${extension}`;
    const finalFile = path.join(paths.exportsDir, storedName);
    const cleanup: string[] = [];

    try {
      const partial =
        type === 'sql' ? await this.#createSql(id, sqlTarget, cleanup) : await this.#createZip(id, type, cleanup);
      fs.renameSync(partial, finalFile);
    } catch (error) {
      fs.rmSync(finalFile, { force: true });
      for (const item of cleanup) fs.rmSync(item, { recursive: true, force: true });
      throw error;
    }
    for (const item of cleanup) fs.rmSync(item, { recursive: true, force: true });

    const createdAt = new Date();
    const days = store.get().retention.days;
    const record: StoredExport = {
      id,
      type,
      fileName: this.#fileName(type, sqlTarget),
      sizeBytes: fs.statSync(finalFile).size,
      createdAt: createdAt.toISOString(),
      expiresAt:
        PRIVATE_TYPES.includes(type) && days !== null
          ? new Date(createdAt.getTime() + days * DAY_MS).toISOString()
          : null,
      ...(type === 'sql' ? { sqlTarget } : {}),
      storedName,
    };
    store.update((draft) => {
      draft.exports.unshift(record);
    });
    store.addActivity('export', `Exportación creada (${TYPE_LABELS[type]})`);
    this.runRetention();
    return this.#toRecord(record);
  }

  #fileName(type: ExportType, sqlTarget: SqlTarget): string {
    switch (type) {
      case 'theme':
        return `${THEME_SLUG}-${today()}.zip`;
      case 'plugin':
        return `${PLUGIN_SLUG}-${today()}.zip`;
      case 'puente':
        return `${PUENTE_SLUG}-${today()}.zip`;
      case 'backup':
        return `studio-backup-${today()}.zip`;
      case 'sql':
        return `studio-db-${today()}${sqlTarget === 'mariadb1011' ? '-mariadb' : ''}.sql`;
    }
  }

  async #createZip(id: string, type: Exclude<ExportType, 'sql'>, cleanup: string[]): Promise<string> {
    const { paths, storage, runtime } = this.#deps;
    const partial = path.join(paths.studioTmpDir, `${id}.zip.partial`);
    cleanup.push(partial);
    let entries: ZipEntry[];

    if (type === 'theme') {
      await this.#deps.syncTheme();
      entries = [{ kind: 'directory', source: themeDir(paths), prefix: THEME_SLUG, distignore: true }];
    } else if (type === 'plugin') {
      entries = [{ kind: 'directory', source: pluginDir(paths), prefix: PLUGIN_SLUG, distignore: true }];
    } else if (type === 'puente') {
      if (!fs.existsSync(puenteDir(paths))) {
        throw new HttpError(409, 'EXPORT_FAILED', 'El plugin Puente Sync todavía no existe en wordpress/plugins/puente-sync.');
      }
      entries = [{ kind: 'directory', source: puenteDir(paths), prefix: PUENTE_SLUG, distignore: true }];
    } else {
      // Copia del CMS: instantánea con la cola quieta (ninguna escritura en SQLite
      // mientras se copia) y empaquetado fuera de la cola.
      const copyDir = path.join(paths.studioTmpDir, `${id}-backup`);
      cleanup.push(copyDir);
      const copyMeter = storage.meter('La copia temporal del CMS');
      await runtime.exclusive('backup snapshot', async () => {
        copyDirectoryMetered(paths.htdocsDir, path.join(copyDir, 'htdocs'), copyMeter, (rel) => rel.endsWith('.lock'));
      });
      entries = [
        { kind: 'text', name: 'LEEME-COPIA-PRIVADA.txt', contents: BACKUP_README },
        { kind: 'directory', source: path.join(copyDir, 'htdocs'), prefix: 'htdocs' },
        { kind: 'directory', source: paths.themesDir, prefix: 'sources/themes' },
        { kind: 'directory', source: paths.pluginsDir, prefix: 'sources/plugins' },
        { kind: 'directory', source: paths.runtimeScriptsDir, prefix: 'sources/runtime' },
        ...[paths.configFile, paths.blueprintFile]
          .filter((file) => fs.existsSync(file))
          .map((file): ZipEntry => ({ kind: 'file', source: file, name: `sources/${path.basename(file)}` })),
      ];
    }

    await writeZip(partial, entries, storage.meter(`El ZIP de ${TYPE_LABELS[type]}`));
    return partial;
  }

  async #createSql(id: string, target: SqlTarget, cleanup: string[]): Promise<string> {
    const { paths, storage, runtime } = this.#deps;
    const name = `${id}.sql.partial`;
    const partial = path.join(paths.studioTmpDir, name);
    cleanup.push(partial);
    const meter = storage.meter('El volcado SQL');
    await runtime.runScript('export-sql', { file: name, target, maxBytes: meter.remaining });
    if (!fs.existsSync(partial)) throw new HttpError(500, 'EXPORT_FAILED', 'El volcado SQL no se generó.');
    fs.chmodSync(partial, 0o600);
    meter.add(fs.statSync(partial).size);
    return partial;
  }
}
