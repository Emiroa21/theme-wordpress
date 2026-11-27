import type { RuntimeStatus } from '@workspace/api-client-react';
import { clsx } from 'clsx';

const LABELS: Record<RuntimeStatus['state'], string> = {
  starting: 'Iniciando',
  ready: 'Listo',
  error: 'Error',
};

/** Indicador del runtime de WordPress (punto de color + texto). */
export function RuntimeIndicator({ status, compact }: { status: RuntimeStatus | undefined; compact?: boolean }) {
  const state = status?.state;
  return (
    <span className="inline-flex items-center gap-2 text-xs font-medium text-zinc-700" title={status?.error}>
      <span className="relative flex size-2.5">
        {state === 'starting' && (
          <span className="absolute inline-flex size-full animate-ping rounded-full bg-amber-400 opacity-75" />
        )}
        <span
          className={clsx(
            'relative inline-flex size-2.5 rounded-full',
            state === 'ready' && 'bg-emerald-500',
            state === 'starting' && 'bg-amber-500',
            state === 'error' && 'bg-red-500',
            !state && 'bg-zinc-300',
          )}
        />
      </span>
      {compact ? (state ? LABELS[state] : '…') : `WordPress: ${state ? LABELS[state].toLowerCase() : 'sin conexión'}`}
    </span>
  );
}
