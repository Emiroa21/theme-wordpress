import { randomUUID } from 'node:crypto';
import type Anthropic from '@anthropic-ai/sdk';
import type { BetaMessage, BetaMessageParam } from '@anthropic-ai/sdk/resources/beta/messages/messages';
import { type PhpLinter, readSiteManifest, SerialQueue } from '@workspace/wordpress-runtime';

import { HttpError } from '../errors.js';
import type { ActiveSiteContext, SiteManager } from '../services/sites.js';
import { sha256 } from '../services/source-files.js';
import { AGENTS, systemPrompt } from './agents.js';
import { AI_MODEL, type AiProvider, describeAiError, estimateCost } from './client.js';
import { AgentFiles, diffChange, undoChanges } from './files.js';
import { RunError, runAgentLoop } from './runner.js';
import { listThreads, loadRun, loadThread, saveRun, saveThread } from './store.js';
import { buildTools, type ToolContext } from './tools.js';
import type {
  AiAgentId,
  AiFileDiff,
  AiRun,
  AiStatus,
  AiThread,
  AiThreadSummary,
  AiUndoResult,
  StoredRun,
} from './types.js';

export interface AiLimits {
  toolCalls: number;
  /** Tokens de entrada, salida y escritura de caché por ejecución. */
  tokens: number;
}

export const DEFAULT_AI_LIMITS: AiLimits = { toolCalls: 60, tokens: 600_000 };

export interface AiManagerDeps {
  sites: SiteManager;
  writes: SerialQueue;
  linter: PhpLinter;
  provider: AiProvider;
  limits?: AiLimits;
  onError?: (error: unknown) => void;
}

interface ActiveRun {
  run: StoredRun;
  site: string;
  controller: AbortController;
  done: Promise<void>;
}

const now = (): string => new Date().toISOString();

/** Vista pública de una ejecución (sin el contenido anterior de los archivos). */
function toPublic(run: StoredRun, after = 0): AiRun {
  return {
    ...run,
    events: run.events.filter((event) => event.seq > after),
    changes: run.changes.map((change) => ({
      path: change.path,
      action: change.before === null ? 'created' : change.afterSha === null ? 'deleted' : 'modified',
    })),
  };
}

/** Conversaciones y ejecuciones de los agentes. Solo hay una ejecución a la vez. */
export class AiManager {
  readonly #deps: AiManagerDeps;
  #active: ActiveRun | null = null;

  constructor(deps: AiManagerDeps) {
    this.#deps = deps;
  }

  isRunning(): boolean {
    return this.#active !== null;
  }

  whenIdle(): Promise<void> {
    return this.#active?.done ?? Promise.resolve();
  }

  async stop(): Promise<void> {
    this.#active?.controller.abort();
    await this.whenIdle();
  }

  status(): AiStatus {
    const site = this.#deps.sites.current().paths.siteSlug;
    return {
      configured: this.#deps.provider.configured(),
      model: AI_MODEL,
      agents: Object.values(AGENTS).map(({ id, name, description }) => ({ id, name, description })),
      ...(this.#active?.site === site ? { activeRunId: this.#active.run.id } : {}),
    };
  }

  threads(): AiThreadSummary[] {
    return listThreads(this.#deps.sites.current().paths);
  }

  thread(id: string): AiThread {
    return loadThread(this.#deps.sites.current().paths, id);
  }

  createThread(title?: string): AiThread {
    const at = now();
    const thread: AiThread = { id: randomUUID(), title: title?.trim() || 'Nueva conversación', createdAt: at, updatedAt: at, messages: [] };
    saveThread(this.#deps.sites.current().paths, thread);
    return thread;
  }

  run(id: string, after = 0): AiRun {
    return toPublic(this.#find(id), after);
  }

  diff(id: string, file: string): AiFileDiff {
    const change = this.#find(id).changes.find((item) => item.path === file);
    if (!change) throw new HttpError(404, 'NOT_FOUND', 'La ejecución no cambió ese archivo.');
    return diffChange(this.#deps.sites.current().paths, change);
  }

  send(threadId: string, input: { text: string; agent?: AiAgentId | undefined }): { runId: string } {
    const { sites, provider } = this.#deps;
    const context = sites.current();
    const thread = loadThread(context.paths, threadId);
    const text = input.text.trim();
    if (!text) throw new HttpError(400, 'BAD_REQUEST', 'El mensaje está vacío.');
    if (!provider.configured()) {
      throw new HttpError(409, 'AI_NOT_CONFIGURED', 'Falta la clave de Anthropic: añade ANTHROPIC_API_KEY en .env.local y reinicia la API.');
    }
    if (this.#active) throw new HttpError(409, 'AI_BUSY', 'Ya hay una ejecución de IA en curso. Espera o cancélala.');

    const client = provider.create();
    const agent = input.agent ?? 'director';
    const run: StoredRun = {
      id: randomUUID(),
      threadId: thread.id,
      agent,
      status: 'running',
      startedAt: now(),
      events: [],
      plan: [],
      changes: [],
      usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, estimatedCostUsd: 0 },
      undone: false,
    };
    if (thread.messages.length === 0 && thread.title === 'Nueva conversación') thread.title = text.slice(0, 80);
    thread.messages.push({ role: 'user', text, agent, at: run.startedAt, runId: run.id });
    thread.updatedAt = run.startedAt;
    saveThread(context.paths, thread);
    saveRun(context.paths, run);

    const controller = new AbortController();
    const active: ActiveRun = { run, site: context.paths.siteSlug, controller, done: Promise.resolve() };
    this.#active = active;
    context.store.addActivity('ai', `IA en marcha (${AGENTS[agent].name})`);
    active.done = this.#execute(client, context, active, thread)
      .catch((error: unknown) => this.#deps.onError?.(error))
      .finally(() => {
        this.#active = null;
      });
    return { runId: run.id };
  }

  cancel(id: string): AiRun {
    const run = this.#find(id);
    if (this.#active?.run.id !== run.id) throw new HttpError(409, 'BAD_REQUEST', 'La ejecución ya terminó.');
    this.#active.controller.abort();
    return toPublic(run);
  }

  async undo(id: string): Promise<AiUndoResult> {
    const result = await this.#deps.writes.run('ai undo', async () => {
      if (this.#active) throw new HttpError(409, 'AI_BUSY', 'Espera a que termine la ejecución en curso.');
      const { paths, store } = this.#deps.sites.current();
      const run = loadRun(paths, id);
      if (run.undone) throw new HttpError(409, 'BAD_REQUEST', 'Esta ejecución ya se deshizo.');
      const undone = undoChanges(paths, run.changes);
      saveRun(paths, { ...run, undone: true });
      store.addActivity('ai', `Cambios de IA deshechos (${undone.restored.length} archivo(s))`);
      return undone;
    });
    return result;
  }

  #find(id: string): StoredRun {
    const { paths } = this.#deps.sites.current();
    if (this.#active?.run.id === id && this.#active.site === paths.siteSlug) return this.#active.run;
    const run = loadRun(paths, id);
    // Quedó «en curso» porque la API se detuvo a mitad.
    if (run.status === 'running') {
      Object.assign(run, { status: 'error', error: 'La ejecución se interrumpió al detenerse el estudio.', finishedAt: now() });
      saveRun(paths, run);
    }
    return run;
  }

  async #execute(client: Anthropic, context: ActiveSiteContext, active: ActiveRun, thread: AiThread): Promise<void> {
    const { writes, linter, limits = DEFAULT_AI_LIMITS } = this.#deps;
    const { paths, runtime, store } = context;
    const { run, controller } = active;
    const { signal } = controller;
    const manifest = readSiteManifest(paths.projectRoot, paths.siteSlug);
    const delegations = new SerialQueue();
    let toolCalls = 0;
    let seq = 0;

    const emit: ToolContext['emit'] = (agent, type, message, extra) => {
      run.events.push({ seq: (seq += 1), at: now(), agent, type, message, ...extra });
      saveRun(paths, run);
    };
    const files = new AgentFiles({
      paths,
      linter,
      writes,
      signal,
      changes: {
        record: (file, before, after) => {
          const afterSha = after === null ? null : sha256(after);
          const existing = run.changes.find((change) => change.path === file);
          if (existing) existing.afterSha = afterSha;
          else run.changes.push({ path: file, before, afterSha });
          // Se guarda antes de tocar el archivo: se puede deshacer aunque el proceso muera.
          saveRun(paths, run);
        },
      },
    });

    const onMessage = (agent: AiAgentId) => (message: BetaMessage) => {
      const usage = run.usage;
      usage.inputTokens += message.usage.input_tokens;
      usage.outputTokens += message.usage.output_tokens;
      usage.cacheReadTokens += message.usage.cache_read_input_tokens ?? 0;
      usage.cacheWriteTokens += message.usage.cache_creation_input_tokens ?? 0;
      usage.estimatedCostUsd = estimateCost(usage);
      for (const block of message.content) {
        if (block.type === 'text' && block.text.trim()) emit(agent, 'text', block.text.trim().slice(0, 8000));
      }
      saveRun(paths, run);
      const spent = usage.inputTokens + usage.outputTokens + usage.cacheWriteTokens;
      if (spent > limits.tokens && message.stop_reason === 'tool_use') {
        throw new RunError(`Se agotó el presupuesto de ${limits.tokens} tokens de la ejecución.`);
      }
    };

    const runAgent = (id: AiAgentId, messages: BetaMessageParam[]): Promise<string> => {
      const agent = AGENTS[id];
      const tools: ToolContext = {
        paths,
        runtime,
        linter,
        files,
        signal,
        emit,
        countCall: () => {
          toolCalls += 1;
          if (toolCalls > limits.toolCalls) {
            throw new Error(`Se alcanzó el límite de ${limits.toolCalls} acciones. No uses más herramientas y entrega tu informe.`);
          }
        },
        setPlan: (steps) => {
          run.plan = steps;
          saveRun(paths, run);
        },
        // De uno en uno: dos agentes escribiendo a la vez se pisarían.
        delegate: (target, task) =>
          delegations.run(`delegate ${target}`, () => runAgent(target, [{ role: 'user', content: task }])),
      };
      return runAgentLoop({
        client,
        agent,
        system: systemPrompt(agent, manifest),
        messages,
        tools: buildTools(tools, agent),
        signal,
        onMessage: onMessage(id),
      });
    };

    try {
      const history: BetaMessageParam[] = thread.messages.map((message) => ({ role: message.role, content: message.text }));
      const report = await runAgent(run.agent, history);
      signal.throwIfAborted();
      const fresh = loadThread(paths, thread.id);
      fresh.messages.push({ role: 'assistant', text: report, agent: run.agent, at: now(), runId: run.id });
      fresh.updatedAt = now();
      saveThread(paths, fresh);
      run.status = 'done';
    } catch (error) {
      if (signal.aborted) {
        run.status = 'cancelled';
      } else {
        run.status = 'error';
        run.error = describeAiError(error);
        emit(run.agent, 'error', run.error, { ok: false });
      }
    }
    run.finishedAt = now();
    saveRun(paths, run);
    const outcome = { done: 'terminada', error: 'con error', cancelled: 'cancelada', running: 'en curso' }[run.status];
    store.addActivity('ai', `IA ${outcome} (${run.changes.length} archivo(s) cambiados)`);
  }
}
