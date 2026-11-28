import type {
  CreateAiThreadResponse,
  GetAiRunDiffResponse,
  GetAiRunResponse,
  GetAiStatusResponse,
  ListAiThreadsResponse,
  UndoAiRunResponse,
} from '@workspace/api-zod';
import type { z } from 'zod';

/** Tipos del contrato (derivados de los esquemas Zod generados). */
export type AiStatus = z.infer<typeof GetAiStatusResponse>;
export type AiAgentInfo = AiStatus['agents'][number];
export type AiAgentId = AiAgentInfo['id'];
export type AiThread = z.infer<typeof CreateAiThreadResponse>;
export type AiMessage = AiThread['messages'][number];
export type AiThreadSummary = z.infer<typeof ListAiThreadsResponse>['threads'][number];
export type AiRun = z.infer<typeof GetAiRunResponse>;
export type AiEvent = AiRun['events'][number];
export type AiEventType = AiEvent['type'];
export type AiPlanStep = AiRun['plan'][number];
export type AiUsage = AiRun['usage'];
export type AiUndoResult = z.infer<typeof UndoAiRunResponse>;
export type AiFileDiff = z.infer<typeof GetAiRunDiffResponse>;

/** Cambio de un archivo del sitio, con lo necesario para deshacerlo. */
export interface StoredChange {
  /** Relativa a sites/<slug>. */
  path: string;
  /** Contenido anterior a la ejecución; null si no existía. */
  before: string | null;
  /** sha256 de lo último que dejó la ejecución; null si lo borró. */
  afterSha: string | null;
}

export interface StoredRun extends Omit<AiRun, 'changes'> {
  changes: StoredChange[];
}
