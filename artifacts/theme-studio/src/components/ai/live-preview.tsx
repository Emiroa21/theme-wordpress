import { getGetPreviewInfoQueryKey, useGetPreviewInfo, type Viewport } from '@workspace/api-client-react';
import { clsx } from 'clsx';
import { Monitor, RefreshCw, Smartphone, Tablet } from 'lucide-react';
import { useEffect, useState } from 'react';

import { useFitScale } from '../../lib/fit-scale';
import { SITE_PATH } from '../../lib/studio';
import { Button, Input, Spinner } from '../ui';

const ICONS = { desktop: Monitor, tablet: Tablet, mobile: Smartphone } as const;
/** Agrupa varios cambios seguidos en una sola recarga. */
const RELOAD_DELAY_MS = 1500;

/** Vista previa del sitio activo que se recarga cuando los agentes cambian algo. */
export function LivePreview({ version }: { version: string }) {
  const info = useGetPreviewInfo({
    query: {
      queryKey: getGetPreviewInfoQueryKey(),
      refetchInterval: (query) => (query.state.data?.runtime.state === 'starting' ? 2000 : false),
    },
  });
  const [viewportId, setViewportId] = useState<Viewport['id']>('desktop');
  const [path, setPath] = useState('/');
  const [pathInput, setPathInput] = useState('/');
  const [applied, setApplied] = useState(version);
  const [manual, setManual] = useState(0);

  useEffect(() => {
    const handle = setTimeout(() => setApplied(version), RELOAD_DELAY_MS);
    return () => clearTimeout(handle);
  }, [version]);

  const viewports = info.data?.viewports ?? [];
  const viewport = viewports.find((v) => v.id === viewportId) ?? viewports[0];
  const { ref, scale } = useFitScale(viewport?.width ?? 1440);
  const ready = info.data?.runtime.state === 'ready';

  return (
    <section aria-label="Vista previa en vivo" className="flex min-w-0 flex-col rounded-xl border border-zinc-200 bg-white shadow-sm">
      <div className="flex flex-wrap items-center gap-2 border-b border-zinc-100 p-3">
        <div role="radiogroup" aria-label="Dispositivo" className="inline-flex rounded-lg border border-zinc-300 p-0.5">
          {viewports.map((v) => {
            const Icon = ICONS[v.id];
            return (
              <button
                key={v.id}
                type="button"
                role="radio"
                aria-checked={v.id === viewport?.id}
                aria-label={v.label}
                title={v.label}
                onClick={() => setViewportId(v.id)}
                className={clsx('rounded-md p-1.5', v.id === viewport?.id ? 'bg-accent text-white' : 'text-zinc-600 hover:bg-zinc-100')}
              >
                <Icon className="size-3.5" aria-hidden />
              </button>
            );
          })}
        </div>
        <form
          className="flex min-w-0 flex-1"
          onSubmit={(e) => {
            e.preventDefault();
            const next = pathInput.startsWith('/') ? pathInput : `/${pathInput}`;
            setPath(next);
            setPathInput(next);
            setManual((n) => n + 1);
          }}
        >
          <Input aria-label="Ruta del sitio" value={pathInput} onChange={(e) => setPathInput(e.target.value)} className="h-8 font-mono text-xs" />
        </form>
        <Button size="sm" aria-label="Recargar la vista previa" icon={<RefreshCw className="size-3.5" />} onClick={() => setManual((n) => n + 1)} />
      </div>
      <div ref={ref} className="overflow-hidden bg-zinc-100 p-4">
        {!viewport || !ready ? (
          <div className="grid h-72 place-items-center">
            <Spinner label={info.data?.runtime.state === 'error' ? 'WordPress no está disponible' : 'WordPress está arrancando…'} />
          </div>
        ) : (
          <div className="mx-auto" style={{ width: viewport.width * scale, height: viewport.height * scale }}>
            <iframe
              key={`${applied}-${manual}-${viewport.id}`}
              title={`Vista previa (${viewport.label})`}
              src={`${SITE_PATH}${path}`}
              width={viewport.width}
              height={viewport.height}
              style={{ transform: `scale(${scale})`, transformOrigin: 'top left' }}
              className="rounded-lg border border-zinc-300 bg-white shadow-lg"
            />
          </div>
        )}
      </div>
    </section>
  );
}
