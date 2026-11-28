import { useQueryClient } from '@tanstack/react-query';
import {
  type AiAgentId,
  getGetAiStatusQueryKey,
  getGetAiThreadQueryKey,
  getListAiThreadsQueryKey,
  useCreateAiThread,
  useGetAiThread,
  useListAiThreads,
  useSendAiMessage,
} from '@workspace/api-client-react';
import { clsx } from 'clsx';
import { MessageSquarePlus, Send, Sparkles } from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useSearch } from 'wouter';

import { LivePreview } from '../components/ai/live-preview';
import { RunView } from '../components/ai/run-view';
import { useToast } from '../components/toast';
import { Alert, Button, PageHeader, Spinner } from '../components/ui';
import { errorMessage } from '../lib/errors';
import { formatRelative } from '../lib/format';
import { useAiStatus } from '../lib/studio';

const EXAMPLES = [
  'Crea la web de una cafetería de barrio: portada, carta y contacto, con colores cálidos.',
  'Cambia la paleta a tonos azules y mejora el contraste de la cabecera.',
  'Revisa la portada y dime qué mejorar en accesibilidad y SEO.',
];

export function AiPage() {
  const toast = useToast();
  const client = useQueryClient();
  const [, navigate] = useLocation();
  const requested = new URLSearchParams(useSearch()).get('thread');
  const status = useAiStatus();
  const threads = useListAiThreads({ query: { queryKey: getListAiThreadsQueryKey() } });
  /** «new»: el usuario pidió empezar de cero y la conversación aún no existe. */
  const selected = requested ?? threads.data?.threads[0]?.id ?? 'new';
  const threadId = selected === 'new' ? null : selected;
  const thread = useGetAiThread(threadId ?? '', {
    query: { queryKey: getGetAiThreadQueryKey(threadId ?? ''), enabled: threadId !== null },
  });

  const [text, setText] = useState('');
  const [agent, setAgent] = useState<AiAgentId>('director');
  const [previewVersion, setPreviewVersion] = useState('inicial');
  const onProgress = useCallback((version: string) => setPreviewVersion(version), []);
  const create = useCreateAiThread();
  const send = useSendAiMessage();
  const sending = create.isPending || send.isPending;
  const busy = Boolean(status.data?.activeRunId);
  const configured = status.data?.configured ?? false;
  const canSend = configured && !busy && !sending && text.trim().length > 0;

  const messages = thread.data?.messages ?? [];
  const bottom = useRef<HTMLDivElement>(null);
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: 'nearest' });
  }, [messages.length]);

  const submit = async (event?: FormEvent) => {
    event?.preventDefault();
    if (!canSend) return;
    try {
      const id = threadId ?? (await create.mutateAsync({ data: {} })).id;
      await send.mutateAsync({ threadId: id, data: { text: text.trim(), agent } });
      setText('');
      await Promise.all([
        client.invalidateQueries({ queryKey: getGetAiThreadQueryKey(id) }),
        client.invalidateQueries({ queryKey: getListAiThreadsQueryKey() }),
        client.invalidateQueries({ queryKey: getGetAiStatusQueryKey() }),
      ]);
      navigate(`/ai?thread=${id}`, { replace: true });
    } catch (error) {
      toast.error('No se envió el mensaje', errorMessage(error));
    }
  };

  const userMessages = messages.filter((m) => m.role === 'user');
  const agents = status.data?.agents ?? [];
  const agentName = (id: AiAgentId) => agents.find((a) => a.id === id)?.name ?? id;

  return (
    <>
      <PageHeader
        title="Estudio IA"
        description="Describe lo que quieres y los agentes construyen el sitio activo: diseño, plantillas, contenido y revisión."
      />
      {status.data && !configured && (
        <Alert tone="warning" className="mb-4" title="Falta la clave de Anthropic">
          Copia <code>.env.example</code> como <code>.env.local</code>, añade <code>ANTHROPIC_API_KEY</code> y reinicia{' '}
          <code>pnpm dev</code>. Cada ejecución consume tokens de tu cuenta.
        </Alert>
      )}
      {status.error && <Alert className="mb-4">{errorMessage(status.error)}</Alert>}

      <div className="grid items-start gap-4 lg:grid-cols-[13rem_minmax(0,1fr)] 2xl:grid-cols-[13rem_minmax(0,1fr)_minmax(0,1fr)]">
        <nav aria-label="Conversaciones" className="rounded-xl border border-zinc-200 bg-white p-2 shadow-sm">
          <Button className="w-full" size="sm" icon={<MessageSquarePlus className="size-3.5" />} onClick={() => navigate('/ai?thread=new')}>
            Nueva conversación
          </Button>
          <ul className="mt-2 max-h-40 space-y-0.5 overflow-y-auto lg:max-h-[60vh]">
            {threads.data?.threads.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  aria-current={item.id === threadId ? 'true' : undefined}
                  onClick={() => navigate(`/ai?thread=${item.id}`)}
                  className={clsx(
                    'w-full rounded-lg px-2 py-1.5 text-left',
                    item.id === threadId ? 'bg-accent/10 text-accent' : 'text-zinc-700 hover:bg-zinc-100',
                  )}
                >
                  <span className="block truncate text-xs font-medium">{item.title}</span>
                  <span className="block text-[11px] text-zinc-400">{formatRelative(item.updatedAt)}</span>
                </button>
              </li>
            ))}
          </ul>
        </nav>

        <section aria-label="Conversación" className="flex min-w-0 flex-col rounded-xl border border-zinc-200 bg-white shadow-sm">
          <div className="max-h-[65vh] min-h-64 space-y-4 overflow-y-auto p-4">
            {threadId && thread.isLoading && <Spinner />}
            {thread.error && <Alert>{errorMessage(thread.error)}</Alert>}
            {userMessages.length === 0 && !thread.isLoading && (
              <div className="py-6 text-center">
                <Sparkles className="mx-auto size-7 text-zinc-300" aria-hidden />
                <p className="mt-2 text-sm text-zinc-500">¿Qué construimos? Por ejemplo:</p>
                <ul className="mx-auto mt-3 max-w-md space-y-2">
                  {EXAMPLES.map((example) => (
                    <li key={example}>
                      <button type="button" onClick={() => setText(example)} className="w-full rounded-lg border border-zinc-200 px-3 py-2 text-left text-xs text-zinc-700 hover:bg-zinc-50">
                        {example}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {userMessages.map((message, index) => {
              const answer = messages.find((m) => m.role === 'assistant' && m.runId === message.runId);
              return (
                <div key={message.runId} className="space-y-3">
                  <div className="ml-auto w-fit max-w-[90%] rounded-xl bg-accent/10 px-3 py-2">
                    <p className="text-[11px] font-medium text-zinc-500">Tú → {agentName(message.agent)}</p>
                    <p className="text-sm break-words whitespace-pre-wrap text-zinc-900">{message.text}</p>
                  </div>
                  <RunView runId={message.runId} threadId={threadId!} agents={agents} latest={index === userMessages.length - 1} onProgress={onProgress}>
                    {answer && (
                      <div className="rounded-xl border border-zinc-200 px-3 py-2">
                        <p className="text-[11px] font-medium text-zinc-500">{agentName(answer.agent)}</p>
                        <p className="text-sm break-words whitespace-pre-wrap text-zinc-800">{answer.text}</p>
                      </div>
                    )}
                  </RunView>
                </div>
              );
            })}
            <div ref={bottom} />
          </div>

          <form onSubmit={(e) => void submit(e)} className="space-y-2 border-t border-zinc-200 p-3">
            <label className="sr-only" htmlFor="ai-message">Mensaje para los agentes</label>
            <textarea
              id="ai-message"
              rows={3}
              maxLength={20000}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void submit();
              }}
              placeholder="Describe el sitio o el cambio que quieres…"
              className="w-full resize-y rounded-lg border border-zinc-300 px-3 py-2 text-sm shadow-sm focus:border-accent focus:outline-none"
            />
            <div className="flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-2 text-xs text-zinc-600">
                Agente
                <select value={agent} onChange={(e) => setAgent(e.target.value as AiAgentId)} className="h-8 rounded-lg border border-zinc-300 bg-white px-2 text-xs">
                  {agents.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.id === 'director' ? 'Director (automático)' : a.name}
                    </option>
                  ))}
                </select>
              </label>
              <span className="min-w-0 flex-1 truncate text-[11px] text-zinc-400">
                {busy ? 'Hay una ejecución en curso.' : `${agents.find((a) => a.id === agent)?.description ?? ''} · Ctrl+Enter`}
              </span>
              <Button type="submit" variant="primary" size="sm" icon={<Send className="size-3.5" />} loading={sending} disabled={!canSend}>
                Enviar
              </Button>
            </div>
          </form>
        </section>

        <div className="min-w-0 lg:col-span-2 2xl:col-span-1">
          <LivePreview version={previewVersion} />
        </div>
      </div>
    </>
  );
}
