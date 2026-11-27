import fs from 'node:fs';

import { isProcessAlive } from './lock.js';
import { writeFileAtomic } from './paths.js';

export type RuntimeState = 'starting' | 'ready' | 'error';

/** Misma forma que `RuntimeStatus` del contrato OpenAPI. */
export interface RuntimeStatus {
  state: RuntimeState;
  phpVersion?: string;
  wordpressVersion?: string;
  startedAt?: string;
  error?: string;
}

/** Lo que se guarda en .local/studio/runtime.json para `pnpm wp:status`. */
export interface RuntimeStatusFile extends RuntimeStatus {
  pid: number;
  siteUrl: string;
  updatedAt: string;
  stoppedAt?: string;
}

export function writeStatusFile(file: string, status: RuntimeStatusFile): void {
  writeFileAtomic(file, `${JSON.stringify(status, null, 2)}\n`);
}

export interface ObservedStatus {
  status: RuntimeStatusFile | null;
  /** El proceso que escribió el estado sigue vivo y no se detuvo. */
  running: boolean;
}

export function readStatusFile(file: string): ObservedStatus {
  try {
    const status = JSON.parse(fs.readFileSync(file, 'utf8')) as RuntimeStatusFile;
    return { status, running: !status.stoppedAt && isProcessAlive(status.pid) };
  } catch {
    return { status: null, running: false };
  }
}
