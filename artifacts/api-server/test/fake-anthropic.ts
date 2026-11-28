/**
 * Cliente real del SDK con un `fetch` simulado que responde en streaming (SSE)
 * según un guion. Así se prueba el Tool Runner de verdad sin red ni tokens.
 */
import Anthropic from '@anthropic-ai/sdk';

import type { AiProvider } from '../src/ai/client.js';

export type Block = { text: string } | { tool: string; input: unknown };

export interface Reply {
  blocks: Block[];
  stopReason?: 'end_turn' | 'tool_use' | 'refusal' | 'max_tokens';
  outputTokens?: number;
}

export interface SentRequest {
  agent: string;
  headers: Headers;
  body: {
    model: string;
    system: string;
    fallbacks?: unknown;
    output_config?: { effort?: string };
    tools: { name: string }[];
    messages: { role: string; content: unknown }[];
  };
}

export type Script = (request: SentRequest, index: number) => Reply | 'hang';

const sse = (events: Record<string, unknown>[]): string =>
  events.map((event) => `event: ${String(event.type)}\ndata: ${JSON.stringify(event)}\n\n`).join('');

function toStream(reply: Reply, index: number): Response {
  const stopReason = reply.stopReason ?? (reply.blocks.some((b) => 'tool' in b) ? 'tool_use' : 'end_turn');
  const events: Record<string, unknown>[] = [
    {
      type: 'message_start',
      message: {
        id: `msg_${index}`,
        type: 'message',
        role: 'assistant',
        model: 'claude-opus-5-5',
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: { input_tokens: 100, output_tokens: 0 },
      },
    },
  ];
  reply.blocks.forEach((block, i) => {
    if ('text' in block) {
      events.push(
        { type: 'content_block_start', index: i, content_block: { type: 'text', text: '' } },
        { type: 'content_block_delta', index: i, delta: { type: 'text_delta', text: block.text } },
      );
    } else {
      events.push(
        {
          type: 'content_block_start',
          index: i,
          content_block: { type: 'tool_use', id: `toolu_${index}_${i}`, name: block.tool, input: {} },
        },
        { type: 'content_block_delta', index: i, delta: { type: 'input_json_delta', partial_json: JSON.stringify(block.input) } },
      );
    }
    events.push({ type: 'content_block_stop', index: i });
  });
  events.push(
    { type: 'message_delta', delta: { stop_reason: stopReason, stop_sequence: null }, usage: { output_tokens: reply.outputTokens ?? 50 } },
    { type: 'message_stop' },
  );
  return new Response(sse(events), { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

export interface FakeAnthropic {
  provider: AiProvider;
  requests: SentRequest[];
  script: Script;
  /** Retardo de cada respuesta (para ver el progreso en una demostración). */
  delayMs?: number;
}

export function fakeAnthropic(): FakeAnthropic {
  const fake: FakeAnthropic = {
    requests: [],
    script: () => ({ blocks: [{ text: 'Hecho.' }] }),
    provider: {
      configured: () => true,
      create: () =>
        new Anthropic({
          apiKey: 'clave-de-prueba',
          maxRetries: 0,
          fetch: async (_url, init) => {
            const body = JSON.parse(String(init?.body)) as SentRequest['body'];
            const agent = /Eres el agente «([^»]+)»/.exec(body.system)?.[1] ?? '?';
            const headers = new Headers(init?.headers as ConstructorParameters<typeof Headers>[0]);
            const request: SentRequest = { agent, headers, body };
            fake.requests.push(request);
            if (fake.delayMs) await new Promise((resolve) => setTimeout(resolve, fake.delayMs));
            const reply = fake.script(request, fake.requests.length - 1);
            if (reply === 'hang') {
              return new Promise<Response>((_resolve, reject) => {
                const abort = () => reject(new DOMException('Aborted', 'AbortError'));
                if (init?.signal?.aborted) abort();
                init?.signal?.addEventListener('abort', abort);
              });
            }
            return toStream(reply, fake.requests.length);
          },
        }),
    },
  };
  return fake;
}

/** Resultados de herramientas que recibió el modelo en una petición. */
export function toolResults(request: SentRequest): { content: string; isError: boolean }[] {
  const last = request.body.messages.at(-1);
  if (!last || !Array.isArray(last.content)) return [];
  return (last.content as { type: string; content?: unknown; is_error?: boolean }[])
    .filter((block) => block.type === 'tool_result')
    .map((block) => ({ content: JSON.stringify(block.content), isError: block.is_error === true }));
}
