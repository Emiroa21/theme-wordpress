import fs from 'node:fs';
import path from 'node:path';

/** Otro proceso vivo ya usa este directorio de sitio (y su SQLite). */
export class RuntimeLockedError extends Error {
  constructor(readonly ownerPid: number) {
    super(
      `Otro proceso (PID ${ownerPid}) ya está usando este sitio de WordPress. ` +
        'Solo puede haber un proceso de API por directorio SQLite.',
    );
    this.name = 'RuntimeLockedError';
  }
}

export function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

export function readLockOwner(lockFile: string): number | null {
  try {
    const pid = Number.parseInt(fs.readFileSync(lockFile, 'utf8').trim(), 10);
    return Number.isInteger(pid) ? pid : null;
  } catch {
    return null;
  }
}

/** PID que tiene el bloqueo si está vivo y no es este proceso; si no, null. */
export function activeLockOwner(lockFile: string): number | null {
  const pid = readLockOwner(lockFile);
  return pid !== null && pid !== process.pid && isProcessAlive(pid) ? pid : null;
}

/**
 * Bloqueo exclusivo por PID. Si el dueño anterior murió, se recupera el bloqueo.
 * Devuelve la función de liberación.
 */
export function acquireProcessLock(lockFile: string): () => void {
  fs.mkdirSync(path.dirname(lockFile), { recursive: true, mode: 0o700 });
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const fd = fs.openSync(lockFile, 'wx', 0o600);
      fs.writeSync(fd, String(process.pid));
      fs.closeSync(fd);
      let released = false;
      const release = (): void => {
        if (released) return;
        released = true;
        process.off('exit', release);
        if (readLockOwner(lockFile) === process.pid) fs.rmSync(lockFile, { force: true });
      };
      process.on('exit', release);
      return release;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      const owner = activeLockOwner(lockFile);
      if (owner !== null) throw new RuntimeLockedError(owner);
      fs.rmSync(lockFile, { force: true }); // bloqueo huérfano de un proceso muerto
    }
  }
  throw new Error('No se pudo obtener el bloqueo del sitio de WordPress.');
}
