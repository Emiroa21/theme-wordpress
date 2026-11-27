import fs from 'node:fs';
import path from 'node:path';
import type { StudioPaths } from '@workspace/wordpress-runtime';

import { SpaceLimitError } from '../errors.js';
import type { StateStore } from './state-store.js';
import type { ExportLimits } from './types.js';

const MiB = 1024 * 1024;
/** Cada cuántos bytes escritos se vuelve a medir el disco libre. */
const DISK_RECHECK_BYTES = 8 * MiB;

const formatMiB = (bytes: number): string => `${(bytes / MiB).toFixed(1)} MiB`;

function directorySize(dir: string): number {
  if (!fs.existsSync(dir)) return 0;
  let total = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) total += directorySize(full);
    else if (entry.isFile()) total += fs.statSync(full).size;
  }
  return total;
}

/** Contador de bytes que lanza `SpaceLimitError` en cuanto se supera un límite. */
export interface ByteMeter {
  add(bytes: number): void;
  readonly written: number;
  /** Máximo que todavía puede escribirse con esta medición. */
  readonly remaining: number;
}

export type DiskFree = (dir: string) => number;

const statfsFree: DiskFree = (dir) => {
  const stats = fs.statfsSync(dir);
  return Number(stats.bavail) * Number(stats.bsize);
};

/**
 * Cuotas de exportación: por archivo/copia temporal, total entre exportaciones y
 * copias, y disco libre reservado. Se comprueban antes y durante cada escritura.
 */
export class StorageGuard {
  constructor(
    private readonly paths: StudioPaths,
    private readonly store: StateStore,
    private readonly diskFree: DiskFree = statfsFree,
  ) {}

  limits(): ExportLimits {
    return this.store.get().limits;
  }

  /** Bytes ocupados por exportaciones terminadas y copias/parciales temporales. */
  usedBytes(): number {
    return directorySize(this.paths.exportsDir) + directorySize(this.paths.studioTmpDir);
  }

  diskFreeBytes(): number {
    fs.mkdirSync(this.paths.studioDir, { recursive: true, mode: 0o700 });
    return this.diskFree(this.paths.studioDir);
  }

  info() {
    return { limits: this.limits(), usedBytes: this.usedBytes(), diskFreeBytes: this.diskFreeBytes() };
  }

  /** Crea una medición para un archivo o copia nuevo; falla de inmediato si no hay margen. */
  meter(label: string): ByteMeter {
    const limits = this.limits();
    const remainingTotal = limits.totalBytes - this.usedBytes();
    const freeAtStart = this.diskFreeBytes();
    const remainingDisk = freeAtStart - limits.reservedFreeBytes;
    if (remainingTotal <= 0) {
      throw new SpaceLimitError(
        `Se alcanzó el límite total de exportaciones (${formatMiB(limits.totalBytes)}). Borra exportaciones antiguas o amplía el límite.`,
        { limit: 'total' },
      );
    }
    if (remainingDisk <= 0) {
      throw new SpaceLimitError(
        `Queda menos espacio libre en disco que la reserva (${formatMiB(limits.reservedFreeBytes)}).`,
        { limit: 'reservedFree' },
      );
    }
    const max = Math.min(limits.perFileBytes, remainingTotal, remainingDisk);
    let written = 0;
    let sinceCheck = 0;
    const guard = this;
    return {
      get written() {
        return written;
      },
      get remaining() {
        return Math.max(0, max - written);
      },
      add(bytes: number) {
        written += bytes;
        sinceCheck += bytes;
        if (written > limits.perFileBytes) {
          throw new SpaceLimitError(`${label} supera el límite por archivo (${formatMiB(limits.perFileBytes)}).`, {
            limit: 'perFile',
          });
        }
        if (written > remainingTotal) {
          throw new SpaceLimitError(`${label} supera el límite total de exportaciones (${formatMiB(limits.totalBytes)}).`, {
            limit: 'total',
          });
        }
        if (sinceCheck >= DISK_RECHECK_BYTES) {
          sinceCheck = 0;
          if (guard.diskFreeBytes() < limits.reservedFreeBytes) {
            throw new SpaceLimitError(`Sin espacio libre suficiente en disco al generar ${label}.`, {
              limit: 'reservedFree',
            });
          }
        } else if (written > remainingDisk) {
          throw new SpaceLimitError(`${label} dejaría el disco por debajo de la reserva libre.`, {
            limit: 'reservedFree',
          });
        }
      },
    };
  }
}

/** Copia una carpeta contando bytes en el medidor (copia temporal acotada). */
export function copyDirectoryMetered(source: string, target: string, meter: ByteMeter, skip?: (rel: string) => boolean): void {
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      const rel = path.relative(source, full).split(path.sep).join('/');
      if (skip?.(rel)) continue;
      const dest = path.join(target, rel);
      if (entry.isDirectory()) {
        fs.mkdirSync(dest, { recursive: true, mode: 0o700 });
        walk(full);
      } else if (entry.isFile()) {
        meter.add(fs.statSync(full).size);
        fs.copyFileSync(full, dest);
        fs.chmodSync(dest, 0o600);
      }
    }
  };
  fs.mkdirSync(target, { recursive: true, mode: 0o700 });
  walk(source);
}
