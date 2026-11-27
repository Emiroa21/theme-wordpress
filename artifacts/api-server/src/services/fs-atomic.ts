import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface FileWrite {
  file: string;
  contents: string | Uint8Array;
}

interface Staged extends FileWrite {
  partial: string;
}

/** Inyectable en pruebas para simular fallos a mitad del lote. */
export interface BatchFs {
  rename(from: string, to: string): void;
}

const defaultFs: BatchFs = { rename: (from, to) => fs.renameSync(from, to) };

/**
 * Transacción por lotes: escribe todos los archivos como parciales y luego los
 * renombra. Si algo falla en cualquier punto, restaura los originales y borra
 * los parciales: nunca queda un lote a medias.
 */
export function writeBatchAtomic(writes: FileWrite[], batchFs: BatchFs = defaultFs): void {
  const tag = randomBytes(6).toString('hex');
  const staged: Staged[] = [];
  try {
    for (const write of writes) {
      fs.mkdirSync(path.dirname(write.file), { recursive: true });
      const partial = `${write.file}.studio-${tag}.partial`;
      const mode = fs.existsSync(write.file) ? fs.statSync(write.file).mode & 0o777 : 0o644;
      fs.writeFileSync(partial, write.contents, { mode });
      staged.push({ ...write, partial });
    }
  } catch (error) {
    for (const item of staged) fs.rmSync(item.partial, { force: true });
    throw error;
  }

  const done: { file: string; backup: string | null }[] = [];
  try {
    for (const item of staged) {
      let backup: string | null = null;
      if (fs.existsSync(item.file)) {
        backup = `${item.file}.studio-${tag}.bak`;
        fs.copyFileSync(item.file, backup);
      }
      batchFs.rename(item.partial, item.file);
      done.push({ file: item.file, backup });
    }
  } catch (error) {
    for (const item of done.reverse()) {
      if (item.backup) fs.renameSync(item.backup, item.file);
      else fs.rmSync(item.file, { force: true });
    }
    for (const item of staged) fs.rmSync(item.partial, { force: true });
    for (const item of staged) fs.rmSync(`${item.file}.studio-${tag}.bak`, { force: true });
    throw error;
  }
  for (const item of done) if (item.backup) fs.rmSync(item.backup, { force: true });
}
