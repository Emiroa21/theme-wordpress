import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { writeFileAtomic } from '@workspace/wordpress-runtime';

import type { ActivityEntry, ActivityKind, ExportLimits, ExportRecord } from './types.js';

export const DEFAULT_LIMITS: ExportLimits = {
  perFileBytes: 512 * 1024 * 1024,
  totalBytes: 2 * 1024 * 1024 * 1024,
  reservedFreeBytes: 128 * 1024 * 1024,
};

const MAX_ACTIVITY = 50;

/** Registro guardado (sin `inUse`, que es estado en memoria). */
export interface StoredExport extends Omit<ExportRecord, 'inUse'> {
  /** Nombre del archivo dentro de .local/studio/exports (UUID + extensión). */
  storedName: string;
}

export interface PersistedState {
  version: 1;
  limits: ExportLimits;
  retention: { days: number | null };
  exports: StoredExport[];
  activity: ActivityEntry[];
}

const initialState = (): PersistedState => ({
  version: 1,
  limits: { ...DEFAULT_LIMITS },
  retention: { days: null },
  exports: [],
  activity: [],
});

/**
 * Estado del estudio en .local/studio/state.json. Lecturas y escrituras son
 * síncronas (atómicas respecto al bucle de eventos) y cada escritura es atómica
 * en disco (.partial → rename).
 */
export class StateStore {
  readonly #file: string;
  #state: PersistedState;

  constructor(studioDir: string) {
    this.#file = path.join(studioDir, 'state.json');
    this.#state = this.#load();
  }

  #load(): PersistedState {
    try {
      const raw = JSON.parse(fs.readFileSync(this.#file, 'utf8')) as Partial<PersistedState>;
      const base = initialState();
      return {
        version: 1,
        limits: { ...base.limits, ...raw.limits },
        retention: { days: raw.retention?.days ?? null },
        exports: Array.isArray(raw.exports) ? raw.exports : [],
        activity: Array.isArray(raw.activity) ? raw.activity : [],
      };
    } catch {
      return initialState();
    }
  }

  get(): PersistedState {
    return structuredClone(this.#state);
  }

  update(mutate: (draft: PersistedState) => void): PersistedState {
    const draft = structuredClone(this.#state);
    mutate(draft);
    writeFileAtomic(this.#file, `${JSON.stringify(draft, null, 2)}\n`);
    this.#state = draft;
    return this.get();
  }

  addActivity(kind: ActivityKind, message: string): void {
    this.update((draft) => {
      draft.activity.unshift({ id: randomUUID(), kind, message, at: new Date().toISOString() });
      draft.activity.length = Math.min(draft.activity.length, MAX_ACTIVITY);
    });
  }
}
