/** Bucle de un agente sobre el Tool Runner del SDK (Messages API en streaming). */
import Anthropic from '@anthropic-ai/sdk';
import type { BetaMessage, BetaMessageParam } from '@anthropic-ai/sdk/resources/beta/messages/messages';
import type { BetaRunnableTool } from '@anthropic-ai/sdk/lib/tools/BetaRunnableTool';

import type { AgentDefinition } from './agents.js';
import { AI_MODEL } from './client.js';

const MAX_TOKENS = 32_000;
const MAX_ITERATIONS = 30;
const MAX_STREAM_RETRIES = 2;

/** Fin de la ejecución con un motivo para el usuario. */
export class RunError extends Error {}

export interface AgentLoopInput {
  client: Anthropic;
  agent: AgentDefinition;
  system: string;
  messages: BetaMessageParam[];
  tools: BetaRunnableTool<unknown>[];
  signal: AbortSignal;
  /** Cada respuesta completa; lanza `RunError` para detener la ejecución (p. ej. presupuesto). */
  onMessage(message: BetaMessage): void;
}

const textOf = (message: BetaMessage): string =>
  message.content
    .flatMap((block) => (block.type === 'text' ? [block.text] : []))
    .join('\n')
    .trim();

/** Ejecuta un agente hasta que termina y devuelve su informe final. */
export async function runAgentLoop(input: AgentLoopInput): Promise<string> {
  const { client, agent, signal } = input;
  let messages = input.messages;

  for (let attempt = 0; ; attempt += 1) {
    const runner = client.beta.messages.toolRunner(
      {
        model: AI_MODEL,
        max_tokens: MAX_TOKENS,
        thinking: { type: 'adaptive' },
        output_config: { effort: agent.effort },
        system: input.system,
        messages,
        tools: input.tools,
        // Cachea herramientas, sistema e historial entre vueltas.
        cache_control: { type: 'ephemeral' },
        // Si el modelo declina, la API reintenta con otro modelo.
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        stream: true,
        max_iterations: MAX_ITERATIONS,
        // El historial completo viaja en cada vuelta: la conversación no se guarda en Anthropic.
        thread: false,
      },
      { signal },
    );

    let last: BetaMessage | undefined;
    try {
      for await (const stream of runner) {
        const message = await stream.finalMessage();
        last = message;
        input.onMessage(message);
        // El runner no ejecuta herramientas en estos casos; se informa como error.
        if (message.stop_reason === 'refusal') {
          throw new RunError(`El modelo declinó la petición${message.stop_details?.category ? ` (${message.stop_details.category})` : ''}.`);
        }
        if (message.stop_reason === 'max_tokens') {
          throw new RunError('La respuesta superó el máximo de tokens. Pide el trabajo en partes más pequeñas.');
        }
      }
    } catch (error) {
      // Una conexión cortada o una entrada de herramienta ilegible se repiten desde el mismo punto.
      const retryable = !(error instanceof RunError) && !(error instanceof Anthropic.APIError) && !signal.aborted;
      if (!retryable || attempt >= MAX_STREAM_RETRIES) throw error;
      messages = runner.params.messages;
      continue;
    }
    signal.throwIfAborted();
    if (!last) throw new RunError('El modelo no respondió.');
    if (last.stop_reason === 'tool_use') {
      return `${textOf(last)}\n(Se alcanzó el máximo de vueltas del agente; el trabajo puede estar incompleto.)`.trim();
    }
    return textOf(last) || 'Terminado.';
  }
}
