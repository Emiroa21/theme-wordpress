import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { acquireProcessLock, RuntimeLockedError } from '../src/lock.js';

const dirs: string[] = [];
const tempLock = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-lock-'));
  dirs.push(dir);
  return path.join(dir, 'runtime.lock');
};

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe('acquireProcessLock', () => {
  it('impide un segundo proceso vivo sobre el mismo sitio', () => {
    const lock = tempLock();
    // El proceso padre (vivo) figura como dueño del bloqueo.
    fs.writeFileSync(lock, String(process.ppid));
    expect(() => acquireProcessLock(lock)).toThrow(RuntimeLockedError);
  });

  it('recupera un bloqueo huérfano y lo libera al terminar', () => {
    const lock = tempLock();
    fs.writeFileSync(lock, '999999999');
    const release = acquireProcessLock(lock);
    expect(fs.readFileSync(lock, 'utf8')).toBe(String(process.pid));
    release();
    expect(fs.existsSync(lock)).toBe(false);
  });
});
