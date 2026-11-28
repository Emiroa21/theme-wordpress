/** Conversaciones y ejecuciones de un sitio: .local/sites/<slug>/studio/ai. */
import fs from 'node:fs';
import path from 'node:path';
import { type StudioPaths, writeFileAtomic } from '@workspace/wordpress-runtime';

import { HttpError } from '../errors.js';
import type { AiThread, AiThreadSummary, StoredRun } from './types.js';

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Kind = 'threads' | 'runs';

const dirOf = (paths: StudioPaths, kind: Kind): string => path.join(paths.studioDir, 'ai', kind);

function fileOf(paths: StudioPaths, kind: Kind, id: string): string {
  if (!ID.test(id)) throw new HttpError(404, 'NOT_FOUND', 'No encontrado.');
  return path.join(dirOf(paths, kind), `${id.toLowerCase()}.json`);
}

function load<T>(paths: StudioPaths, kind: Kind, id: string, missing: string): T {
  const file = fileOf(paths, kind, id);
  if (!fs.existsSync(file)) throw new HttpError(404, 'NOT_FOUND', missing);
  return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
}

const save = (paths: StudioPaths, kind: Kind, value: { id: string }): void =>
  writeFileAtomic(fileOf(paths, kind, value.id), `${JSON.stringify(value)}\n`);

export const loadThread = (paths: StudioPaths, id: string): AiThread =>
  load<AiThread>(paths, 'threads', id, 'La conversación no existe.');
export const saveThread = (paths: StudioPaths, thread: AiThread): void => save(paths, 'threads', thread);
export const loadRun = (paths: StudioPaths, id: string): StoredRun =>
  load<StoredRun>(paths, 'runs', id, 'La ejecución no existe.');
export const saveRun = (paths: StudioPaths, run: StoredRun): void => save(paths, 'runs', run);

export function listThreads(paths: StudioPaths): AiThreadSummary[] {
  const dir = dirOf(paths, 'threads');
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((name) => name.endsWith('.json'))
    .map((name) => loadThread(paths, name.slice(0, -'.json'.length)))
    .map(({ messages, ...thread }) => ({ ...thread, messageCount: messages.length }))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}
