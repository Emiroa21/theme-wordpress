import { useSyncTheme } from '@workspace/api-client-react';
import { ExternalLink, LayoutTemplate, RefreshCw } from 'lucide-react';
import { Link } from 'wouter';

import { RuntimeIndicator } from '../components/runtime-status';
import { useToast } from '../components/toast';
import { Alert, Badge, Button, Card, LinkButton, PageHeader, Spinner, Stat } from '../components/ui';
import { errorMessage } from '../lib/errors';
import { formatDate, formatRelative } from '../lib/format';
import { loginUrl, useInvalidateStudio, useStudio } from '../lib/studio';

function TagList({ items, empty }: { items: string[]; empty: string }) {
  if (items.length === 0) return <span className="text-xs text-zinc-400">{empty}</span>;
  return (
    <div className="flex flex-wrap gap-1">
      {items.map((item) => (
        <Badge key={item}>{item}</Badge>
      ))}
    </div>
  );
}

export function OverviewPage() {
  const { data, isLoading, error } = useStudio();
  const invalidate = useInvalidateStudio();
  const toast = useToast();
  const sync = useSyncTheme({
    mutation: {
      onSuccess: (result) => {
        const total = result.templates.length + result.parts.length;
        toast.success(
          total === 0 && !result.globalStyles ? 'No había cambios del Editor que sincronizar' : 'Tema sincronizado',
          [
            result.templates.length && `${result.templates.length} plantilla(s)`,
            result.parts.length && `${result.parts.length} parte(s)`,
            result.globalStyles && 'estilos globales',
            ...result.warnings,
          ]
            .filter(Boolean)
            .join(' · ') || undefined,
        );
        void invalidate();
      },
      onError: (err) => toast.error('No se pudo sincronizar', errorMessage(err)),
    },
  });

  if (isLoading) return <Spinner />;
  if (error || !data) return <Alert title="No se pudo cargar el estado del estudio">{errorMessage(error)}</Alert>;

  const { runtime, theme, plugin, activity } = data;
  const ready = runtime.state === 'ready';

  return (
    <>
      <PageHeader
        title="Resumen"
        description="Estado del WordPress en ejecución, del tema y del plugin, y accesos rápidos."
        actions={
          <>
            <LinkButton href={loginUrl('site-editor')} target="_blank" rel="noreferrer" icon={<LayoutTemplate className="size-4" />} aria-disabled={!ready}>
              Editor del sitio
            </LinkButton>
            <LinkButton variant="primary" href={loginUrl()} target="_blank" rel="noreferrer" icon={<ExternalLink className="size-4" />}>
              Abrir WordPress
            </LinkButton>
          </>
        }
      />

      {runtime.state === 'starting' && (
        <Alert tone="info" title="WordPress está arrancando" className="mb-6">
          La primera vez descarga el núcleo de WordPress e instala el sitio (unos segundos). Esta página se actualiza sola.
        </Alert>
      )}
      {runtime.state === 'error' && (
        <Alert title="WordPress no pudo arrancar" className="mb-6">
          {runtime.error}
        </Alert>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <Card title="Runtime" description="PHP en WebAssembly + SQLite">
          <dl className="grid grid-cols-2 gap-4">
            <Stat label="Estado" value={<RuntimeIndicator status={runtime} compact />} />
            <Stat label="Arranque" value={runtime.startedAt ? formatRelative(runtime.startedAt) : '—'} />
            <Stat label="WordPress" value={runtime.wordpressVersion ?? '—'} />
            <Stat label="PHP" value={runtime.phpVersion ?? '—'} />
          </dl>
        </Card>

        <Card
          title={theme.name}
          description={`Tema de bloques · v${theme.version} · ${theme.fileCount} archivos`}
          actions={
            <Button
              size="sm"
              variant="primary"
              icon={<RefreshCw className="size-3.5" />}
              loading={sync.isPending}
              disabled={!ready}
              onClick={() => sync.mutate()}
            >
              Sincronizar tema
            </Button>
          }
        >
          <dl className="space-y-3">
            <div>
              <dt className="mb-1 text-xs text-zinc-500">Plantillas</dt>
              <dd><TagList items={theme.templates} empty="Ninguna" /></dd>
            </div>
            <div>
              <dt className="mb-1 text-xs text-zinc-500">Partes</dt>
              <dd><TagList items={theme.parts} empty="Ninguna" /></dd>
            </div>
            <div>
              <dt className="mb-1 text-xs text-zinc-500">Patrones</dt>
              <dd><TagList items={theme.patterns} empty="Aún no hay patrones" /></dd>
            </div>
          </dl>
          <p className="mt-4 text-xs text-zinc-500">
            «Sincronizar» copia a los archivos lo que cambiaste en el Editor del sitio.
          </p>
        </Card>

        <Card title={plugin.name} description={`Plugin · v${plugin.version} · ${plugin.fileCount} archivos`}>
          <dt className="mb-1 text-xs text-zinc-500">Bloques</dt>
          <TagList items={plugin.blocks} empty="Aún no hay bloques" />
          <p className="mt-4 text-xs text-zinc-500">
            La lógica que no debe depender del tema vive aquí, así cambiar de tema no rompe el sitio.
          </p>
        </Card>
      </div>

      <Card title="Actividad reciente" className="mt-6">
        {activity.length === 0 ? (
          <p className="text-sm text-zinc-500">
            Todavía no hay actividad. Empieza en <Link href="/files" className="font-medium text-accent hover:underline">Código fuente</Link> o abre WordPress.
          </p>
        ) : (
          <ul className="divide-y divide-zinc-100">
            {activity.slice(0, 12).map((entry) => (
              <li key={entry.id} className="flex items-center justify-between gap-4 py-2 text-sm">
                <span className="text-zinc-800">{entry.message}</span>
                <time dateTime={entry.at} title={formatDate(entry.at)} className="shrink-0 text-xs text-zinc-500">
                  {formatRelative(entry.at)}
                </time>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
