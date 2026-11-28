import * as Dialog from '@radix-ui/react-dialog';
import { useQueryClient } from '@tanstack/react-query';
import {
  type AiAgent,
  type AiEvent,
  type AiFileChange,
  type AiRun,
  getGetAiRunDiffQueryKey,
  getGetAiRunQueryKey,
  getGetAiStatusQueryKey,
  getGetAiThreadQueryKey,
  getListAiThreadsQueryKey,
  getListFilesQueryKey,
  useCancelAiRun,
  useGetAiRun,
  useGetAiRunDiff,
  useUndoAiRun,
} from '@workspace/api-client-react';
import { clsx } from 'clsx';
import {
  AlertCircle,
  CheckCircle2,
  Circle,
  CircleDot,
  Eye,
  FileCode2,
  FileText,
  ListChecks,
  Loader2,
  MessageSquare,
  Square,
  Undo2,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import { lazy, type ReactNode, Suspense, useEffect, useRef, useState } from 'react';
import { Link } from 'wouter';

import { errorMessage } from '../../lib/errors';
import { useInvalidateStudio } from '../../lib/studio';
import { ConfirmDialog } from '../confirm-dialog';
import { useToast } from '../toast';
import { Alert, Badge, Button, Spinner } from '../ui';

const DiffView = lazy(() => import('./diff-view'));

const EVENT_ICONS: Record<AiEvent['type'], typeof Wrench> = {
  text: MessageSquare,
  tool: Wrench,
  file: FileCode2,
  content: FileText,
  delegate: Users,
  plan: ListChecks,
  error: AlertCircle,
};

const STATUS: Record<AiRun['status'], { label: string; tone: 'accent' | 'success' | 'danger' | 'neutral' }> = {
  running: { label: 'Trabajando', tone: 'accent' },
  done: { label: 'Terminada', tone: 'success' },
  error: { label: 'Con error', tone: 'danger' },
  cancelled: { label: 'Cancelada', tone: 'neutral' },
};

const ACTIONS: Record<AiFileChange['action'], string> = { created: 'Nuevo', modified: 'Modificado', deleted: 'Borrado' };

const compact = new Intl.NumberFormat('es-ES', { notation: 'compact', maximumFractionDigits: 1 });
const dollars = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 4 });

function DiffDialog({ runId, path, onClose }: { runId: string; path: string; onClose: () => void }) {
  const params = { path };
  const diff = useGetAiRunDiff(runId, params, {
    query: { queryKey: getGetAiRunDiffQueryKey(runId, params), staleTime: 0, gcTime: 0 },
  });
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-zinc-950/40" />
        <Dialog.Content
          aria-describedby={undefined}
          className="fixed top-1/2 left-1/2 z-50 flex max-h-[85vh] w-[min(94vw,56rem)] -translate-x-1/2 -translate-y-1/2 flex-col rounded-xl bg-white shadow-xl"
        >
          <div className="flex items-center gap-3 border-b border-zinc-200 px-4 py-3">
            <Dialog.Title className="min-w-0 flex-1 truncate font-mono text-sm font-semibold">{path}</Dialog.Title>
            <Dialog.Close asChild>
              <Button size="sm" variant="ghost" aria-label="Cerrar" icon={<X className="size-4" />} />
            </Dialog.Close>
          </div>
          {diff.data?.changedSince && (
            <Alert tone="warning" className="m-3">
              El archivo cambió después de esta ejecución: se compara con su contenido actual.
            </Alert>
          )}
          <div className="min-h-0 overflow-auto text-[13px]">
            {diff.data ? (
              <Suspense fallback={<div className="p-4"><Spinner /></div>}>
                <DiffView before={diff.data.before ?? ''} current={diff.data.current ?? ''} />
              </Suspense>
            ) : (
              <div className="p-4">{diff.error ? <Alert>{errorMessage(diff.error)}</Alert> : <Spinner />}</div>
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function Changes({ run, onUndone }: { run: AiRun; onUndone: () => void }) {
  const toast = useToast();
  const [diffPath, setDiffPath] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const undo = useUndoAiRun({
    mutation: {
      onSuccess: (result) => {
        setConfirming(false);
        toast.success(
          'Cambios deshechos',
          result.skipped.length > 0
            ? `Se conservaron por haber cambiado después: ${result.skipped.join(', ')}`
            : `${result.restored.length} archivo(s) restaurados`,
        );
        onUndone();
      },
      onError: (error) => {
        setConfirming(false);
        toast.error('No se pudo deshacer', errorMessage(error));
      },
    },
  });

  return (
    <div className="rounded-lg border border-zinc-200 bg-white">
      <div className="flex items-center justify-between gap-2 border-b border-zinc-100 px-3 py-2">
        <p className="text-xs font-semibold text-zinc-900">Cambios ({run.changes.length})</p>
        {run.undone ? (
          <Badge>Deshechos</Badge>
        ) : (
          run.status !== 'running' && (
            <Button size="sm" icon={<Undo2 className="size-3.5" />} onClick={() => setConfirming(true)}>
              Deshacer ejecución
            </Button>
          )
        )}
      </div>
      <ul className="divide-y divide-zinc-100">
        {run.changes.map((change) => (
          <li key={change.path} className="flex items-center gap-2 px-3 py-1.5 text-xs">
            <Badge tone={change.action === 'deleted' ? 'danger' : change.action === 'created' ? 'success' : 'neutral'}>
              {ACTIONS[change.action]}
            </Badge>
            <span className="min-w-0 flex-1 truncate font-mono" title={change.path}>
              {change.path}
            </span>
            <Button size="sm" variant="ghost" aria-label={`Ver diferencias de ${change.path}`} title="Ver diferencias" icon={<Eye className="size-3.5" />} onClick={() => setDiffPath(change.path)} />
            {change.path.startsWith('theme/') && change.action !== 'deleted' && (
              <Link
                href={`/files?root=theme&path=${encodeURIComponent(change.path.slice('theme/'.length))}`}
                className="rounded-md px-2 py-1 font-medium text-accent hover:bg-zinc-100"
              >
                Abrir
              </Link>
            )}
          </li>
        ))}
      </ul>
      <p className="border-t border-zinc-100 px-3 py-1.5 text-[11px] text-zinc-500">
        Deshacer restaura archivos y marca. Las páginas, entradas y menús no se revierten.
      </p>
      {diffPath && <DiffDialog runId={run.id} path={diffPath} onClose={() => setDiffPath(null)} />}
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title="Deshacer esta ejecución"
        description="Los archivos que cambiaron los agentes vuelven a como estaban. Lo que hayas editado después se conserva."
        confirmLabel="Deshacer"
        loading={undo.isPending}
        onConfirm={() => undo.mutate({ runId: run.id })}
      />
    </div>
  );
}

/**
 * Una ejecución: actividad en vivo, plan, respuesta (children) y cambios.
 * `onProgress` avisa con una versión nueva cuando cambia algo del sitio.
 */
export function RunView({
  runId,
  threadId,
  agents,
  latest,
  onProgress,
  children,
}: {
  runId: string;
  threadId: string;
  agents: AiAgent[];
  latest: boolean;
  onProgress: (version: string) => void;
  children?: ReactNode;
}) {
  const toast = useToast();
  const client = useQueryClient();
  const invalidateStudio = useInvalidateStudio();
  const query = useGetAiRun(runId, undefined, {
    query: {
      queryKey: getGetAiRunQueryKey(runId),
      refetchInterval: (q) => (q.state.data?.status === 'running' ? 1000 : false),
    },
  });
  const cancel = useCancelAiRun({
    mutation: { onError: (error) => toast.error('No se pudo cancelar', errorMessage(error)) },
  });
  const run = query.data;

  const modifications = run?.events.filter((e) => e.ok && (e.type === 'file' || e.type === 'content')).length ?? 0;
  useEffect(() => {
    if (latest && modifications > 0) onProgress(`${runId}:${modifications}`);
  }, [latest, modifications, runId, onProgress]);

  // Al terminar: la respuesta, los archivos y el estado del estudio han cambiado.
  const previous = useRef(run?.status);
  useEffect(() => {
    if (previous.current === 'running' && run && run.status !== 'running') {
      void client.invalidateQueries({ queryKey: getGetAiThreadQueryKey(threadId) });
      void client.invalidateQueries({ queryKey: getListAiThreadsQueryKey() });
      void client.invalidateQueries({ queryKey: getGetAiStatusQueryKey() });
      void client.invalidateQueries({ queryKey: getListFilesQueryKey() });
      void invalidateStudio();
    }
    previous.current = run?.status;
  }, [run, threadId, client, invalidateStudio]);

  if (!run) return query.error ? <Alert>{errorMessage(query.error)}</Alert> : <Spinner label="Cargando la ejecución…" />;

  const name = (id: AiEvent['agent']) => agents.find((a) => a.id === id)?.name ?? id;
  const running = run.status === 'running';
  const current = running ? run.events.at(-1)?.agent ?? run.agent : null;

  return (
    <div className="space-y-3">
      <details open={latest && (running || run.status === 'error')} className="rounded-lg border border-zinc-200 bg-zinc-50/60">
        <summary className="flex cursor-pointer flex-wrap items-center gap-2 px-3 py-2 text-xs">
          <Badge tone={STATUS[run.status].tone}>
            {running && <Loader2 className="size-3 animate-spin" aria-hidden />}
            {STATUS[run.status].label}
          </Badge>
          <span className="text-zinc-600" aria-live="polite">
            {current ? `${name(current)} está trabajando` : `${run.events.length} paso(s)`}
          </span>
          <span className="ml-auto text-zinc-400" title="Tokens de entrada (incluida la caché) y de salida; coste orientativo">
            {compact.format(run.usage.inputTokens + run.usage.cacheReadTokens + run.usage.cacheWriteTokens)} ↑ ·{' '}
            {compact.format(run.usage.outputTokens)} ↓ · ≈ {dollars.format(run.usage.estimatedCostUsd)}
          </span>
        </summary>
        <ol className="max-h-72 space-y-1.5 overflow-y-auto border-t border-zinc-200 px-3 py-2">
          {run.events.map((event) => {
            const Icon = EVENT_ICONS[event.type];
            return (
              <li key={event.seq} className="flex gap-2 text-xs">
                <Icon className={clsx('mt-0.5 size-3.5 shrink-0', event.type === 'error' ? 'text-red-600' : 'text-zinc-400')} aria-hidden />
                <span className="shrink-0 font-medium text-zinc-700">{name(event.agent)}</span>
                <span className={clsx('min-w-0 break-words whitespace-pre-wrap', event.type === 'error' ? 'text-red-700' : 'text-zinc-600')}>
                  {event.message}
                </span>
              </li>
            );
          })}
          {run.events.length === 0 && <li className="text-xs text-zinc-500">Esperando la primera respuesta…</li>}
        </ol>
      </details>

      {running && (
        <Button size="sm" icon={<Square className="size-3.5" />} loading={cancel.isPending} onClick={() => cancel.mutate({ runId })}>
          Cancelar
        </Button>
      )}

      {run.plan.length > 0 && (
        <ul aria-label="Plan" className="space-y-1 rounded-lg border border-zinc-200 bg-white px-3 py-2">
          {run.plan.map((step) => {
            const Icon = step.status === 'done' ? CheckCircle2 : step.status === 'in_progress' ? CircleDot : Circle;
            const label = step.status === 'done' ? 'Hecho' : step.status === 'in_progress' ? 'En curso' : 'Pendiente';
            return (
              <li key={step.title} className="flex gap-2 text-xs">
                <Icon className={clsx('mt-0.5 size-3.5 shrink-0', step.status === 'done' ? 'text-emerald-600' : step.status === 'in_progress' ? 'text-accent' : 'text-zinc-300')} aria-label={label} />
                <span className={step.status === 'done' ? 'text-zinc-500' : 'text-zinc-800'}>{step.title}</span>
              </li>
            );
          })}
        </ul>
      )}

      {run.error && <Alert title="La ejecución no terminó">{run.error}</Alert>}
      {children}
      {run.changes.length > 0 && (
        <Changes
          run={run}
          onUndone={() => {
            void client.invalidateQueries({ queryKey: getGetAiRunQueryKey(runId) });
            void client.invalidateQueries({ queryKey: getListFilesQueryKey() });
            void invalidateStudio();
            onProgress(`${runId}:deshecho`);
          }}
        />
      )}
    </div>
  );
}
