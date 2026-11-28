import { getGetPreviewInfoQueryKey, useGetPreviewInfo, type Viewport } from '@workspace/api-client-react';
import { clsx } from 'clsx';
import { ExternalLink, Monitor, RefreshCw, Smartphone, Tablet } from 'lucide-react';
import { useEffect, useState } from 'react';

import { Alert, Button, Input, LinkButton, PageHeader, Spinner } from '../components/ui';
import { errorMessage } from '../lib/errors';
import { SITE_PATH } from '../lib/studio';

const ICONS = { desktop: Monitor, tablet: Tablet, mobile: Smartphone } as const;

/** Escala el lienzo para que el viewport elegido quepa en el ancho disponible. */
function useFitScale(width: number) {
  // Referencia por estado: el lienzo aparece después de cargar los datos.
  const [element, ref] = useState<HTMLDivElement | null>(null);
  const [scale, setScale] = useState(1);
  useEffect(() => {
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      const available = (entry?.contentRect.width ?? width) - 32;
      // Mientras el lienzo no tiene ancho se conserva la escala anterior.
      if (available > 0) setScale(Math.min(1, available / width));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [element, width]);
  return { ref, scale };
}

const normalizePath = (value: string) => {
  const trimmed = value.trim() || '/';
  return trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
};

export function PreviewPage() {
  const info = useGetPreviewInfo({
    query: { queryKey: getGetPreviewInfoQueryKey(), refetchInterval: (q) => (q.state.data?.runtime.state === 'starting' ? 2000 : false) },
  });
  const [viewportId, setViewportId] = useState<Viewport['id']>('desktop');
  const [path, setPath] = useState('/');
  const [pathInput, setPathInput] = useState('/');
  const [reloadKey, setReloadKey] = useState(0);

  const viewports = info.data?.viewports ?? [];
  const viewport = viewports.find((v) => v.id === viewportId) ?? viewports[0];
  const { ref, scale } = useFitScale(viewport?.width ?? 1440);

  if (info.isLoading) return <Spinner />;
  if (info.error || !info.data || !viewport) {
    return <Alert title="No se pudo preparar la vista previa">{errorMessage(info.error)}</Alert>;
  }

  const src = `${SITE_PATH}${normalizePath(path)}`;
  const ready = info.data.runtime.state === 'ready';
  const go = (next: string) => {
    const normalized = normalizePath(next);
    setPath(normalized);
    setPathInput(normalized);
    setReloadKey((k) => k + 1);
  };

  return (
    <>
      <PageHeader
        title="Vista previa"
        description="El sitio real en distintos tamaños de pantalla. Los cambios en archivos se ven al recargar."
        actions={
          <LinkButton href={src} target="_blank" rel="noreferrer" icon={<ExternalLink className="size-4" />}>
            Abrir en pestaña
          </LinkButton>
        }
      />

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div role="radiogroup" aria-label="Dispositivo" className="inline-flex rounded-lg border border-zinc-300 bg-white p-0.5 shadow-sm">
          {viewports.map((v) => {
            const Icon = ICONS[v.id];
            const active = v.id === viewport.id;
            return (
              <button
                key={v.id}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => setViewportId(v.id)}
                className={clsx(
                  'inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition',
                  active ? 'bg-accent text-white' : 'text-zinc-600 hover:bg-zinc-100',
                )}
              >
                <Icon className="size-3.5" aria-hidden />
                {v.label}
                <span className={clsx('tabular-nums', active ? 'text-white/70' : 'text-zinc-400')}>{v.width}</span>
              </button>
            );
          })}
        </div>

        <form
          className="flex min-w-[14rem] flex-1 items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            go(pathInput);
          }}
        >
          <label className="sr-only" htmlFor="preview-path">Ruta del sitio</label>
          <Input id="preview-path" value={pathInput} onChange={(e) => setPathInput(e.target.value)} className="font-mono" />
          <Button type="submit">Ir</Button>
        </form>

        {info.data.pages.length > 1 && (
          <select
            aria-label="Páginas del blueprint"
            className="h-9 rounded-lg border border-zinc-300 bg-white px-2 text-sm shadow-sm"
            value={info.data.pages.some((p) => p.path === path) ? path : ''}
            onChange={(e) => e.target.value && go(e.target.value)}
          >
            <option value="">Páginas…</option>
            {info.data.pages.map((p) => (
              <option key={p.path} value={p.path}>{p.label}</option>
            ))}
          </select>
        )}

        <Button variant="primary" icon={<RefreshCw className="size-4" />} onClick={() => setReloadKey((k) => k + 1)} disabled={!ready}>
          Recargar
        </Button>
      </div>

      <div ref={ref} className="overflow-hidden rounded-xl border border-zinc-200 bg-zinc-100 p-4">
        {!ready ? (
          <div className="grid h-96 place-items-center">
            {info.data.runtime.state === 'error' ? (
              <Alert title="WordPress no está disponible">{info.data.runtime.error}</Alert>
            ) : (
              <Spinner label="WordPress está arrancando…" />
            )}
          </div>
        ) : (
          <div className="mx-auto" style={{ width: viewport.width * scale, height: viewport.height * scale }}>
            <iframe
              key={`${reloadKey}-${viewport.id}`}
              title={`Vista previa (${viewport.label})`}
              src={src}
              width={viewport.width}
              height={viewport.height}
              style={{ transform: `scale(${scale})`, transformOrigin: 'top left' }}
              className="rounded-lg border border-zinc-300 bg-white shadow-lg"
            />
          </div>
        )}
        <p className="mt-3 text-center text-xs text-zinc-500">
          {viewport.width} × {viewport.height} px{scale < 1 && ` · al ${Math.round(scale * 100)} %`}
        </p>
      </div>
    </>
  );
}
