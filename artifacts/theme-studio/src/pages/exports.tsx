import * as Switch from '@radix-ui/react-switch';
import {
  type ExportRecord,
  type ExportType,
  type SqlTarget,
  type StorageInfo,
  useCreateExport,
  useDeleteExport,
  useUpdateExportLimits,
  useUpdateExportRetention,
} from '@workspace/api-client-react';
import { clsx } from 'clsx';
import { Archive, Database, Download, HardDrive, Layers, Package, Plug, Share2, Trash2 } from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';

import { ConfirmDialog } from '../components/confirm-dialog';
import { useToast } from '../components/toast';
import { Alert, Badge, Button, Card, Field, Input, LinkButton, PageHeader, Spinner } from '../components/ui';
import { errorMessage, isApiError } from '../lib/errors';
import { formatBytes, formatDate, MiB } from '../lib/format';
import { downloadUrl, useInvalidateStudio, useStudio } from '../lib/studio';

const TYPES: { type: ExportType; title: string; description: string; icon: ReactNode; private?: boolean }[] = [
  {
    type: 'theme',
    title: 'Tema de bloques',
    description: 'ZIP para Apariencia → Temas → Subir. Sincroniza antes los cambios del Editor. Sin páginas ni imágenes.',
    icon: <Layers className="size-4" />,
  },
  {
    type: 'plugin',
    title: 'Plugin Studio Blocks',
    description: 'ZIP para Plugins → Añadir nuevo → Subir.',
    icon: <Plug className="size-4" />,
  },
  {
    type: 'puente',
    title: 'Puente Sync',
    description: 'Plugin de migración y sincronización para instalar en el otro sitio.',
    icon: <Share2 className="size-4" />,
  },
  {
    type: 'backup',
    title: 'Copia del CMS',
    description: 'Respaldo privado: núcleo, SQLite, medios y fuentes. Incluye usuarios y hashes. No es una migración.',
    icon: <Archive className="size-4" />,
    private: true,
  },
  {
    type: 'sql',
    title: 'SQL para MySQL/MariaDB',
    description: 'Volcado con tipos e índices originales, para cargar con import-studio-sql.php en una base vacía.',
    icon: <Database className="size-4" />,
    private: true,
  },
];

const TYPE_LABEL: Record<ExportType, string> = {
  theme: 'Tema',
  plugin: 'Plugin',
  puente: 'Puente Sync',
  backup: 'Copia CMS',
  sql: 'SQL',
};

function CreateExports() {
  const toast = useToast();
  const invalidate = useInvalidateStudio();
  const [sqlTarget, setSqlTarget] = useState<SqlTarget>('mysql84');
  const [pending, setPending] = useState<ExportType | null>(null);
  const create = useCreateExport({
    mutation: {
      onSuccess: (record) => {
        toast.success('Exportación creada', `${record.fileName} · ${formatBytes(record.sizeBytes)}`);
        void invalidate();
      },
      onError: (error) =>
        toast.error(
          isApiError(error, 'EXPORT_SPACE_LIMIT') ? 'Sin espacio para la exportación' : 'No se pudo exportar',
          errorMessage(error),
        ),
      onSettled: () => setPending(null),
    },
  });

  return (
    <Card title="Crear exportación" description="Los paquetes se generan como archivo parcial privado y solo aparecen aquí si se completan.">
      <ul className="grid gap-3 md:grid-cols-2">
        {TYPES.map((item) => (
          <li key={item.type} className="flex flex-col rounded-lg border border-zinc-200 p-4">
            <div className="flex items-center gap-2">
              <span className="grid size-7 place-items-center rounded-md bg-accent/10 text-accent">{item.icon}</span>
              <h3 className="text-sm font-semibold">{item.title}</h3>
              {item.private && <Badge tone="warning">Privado</Badge>}
            </div>
            <p className="mt-2 flex-1 text-xs text-zinc-600">{item.description}</p>
            <div className="mt-3 flex items-center gap-2">
              {item.type === 'sql' && (
                <select
                  aria-label="Motor de destino"
                  value={sqlTarget}
                  onChange={(e) => setSqlTarget(e.target.value as SqlTarget)}
                  className="h-8 rounded-lg border border-zinc-300 bg-white px-2 text-xs"
                >
                  <option value="mysql84">MySQL 8.4</option>
                  <option value="mariadb1011">MariaDB 10.11</option>
                </select>
              )}
              <Button
                size="sm"
                variant="primary"
                icon={<Package className="size-3.5" />}
                loading={pending === item.type}
                disabled={pending !== null}
                onClick={() => {
                  setPending(item.type);
                  create.mutate({ data: { type: item.type, ...(item.type === 'sql' ? { sqlTarget } : {}) } });
                }}
              >
                Generar
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function ExportsTable({ exports }: { exports: ExportRecord[] }) {
  const toast = useToast();
  const invalidate = useInvalidateStudio();
  const [target, setTarget] = useState<ExportRecord | null>(null);
  const remove = useDeleteExport({
    mutation: {
      onSuccess: () => {
        toast.success('Exportación borrada');
        setTarget(null);
        void invalidate();
      },
      onError: (error) => {
        toast.error('No se pudo borrar', errorMessage(error));
        setTarget(null);
      },
    },
  });

  if (exports.length === 0) {
    return <p className="text-sm text-zinc-500">Todavía no hay exportaciones.</p>;
  }

  return (
    <>
      <div className="-mx-5 overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-zinc-100 text-left text-xs text-zinc-500">
              <th className="px-5 py-2 font-medium">Archivo</th>
              <th className="px-3 py-2 font-medium">Tipo</th>
              <th className="px-3 py-2 text-right font-medium">Tamaño</th>
              <th className="px-3 py-2 font-medium">Creada</th>
              <th className="px-3 py-2 font-medium">Caduca</th>
              <th className="px-5 py-2"><span className="sr-only">Acciones</span></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-100">
            {exports.map((record) => (
              <tr key={record.id}>
                <td className="px-5 py-2.5 font-mono text-xs text-zinc-800">{record.fileName}</td>
                <td className="px-3 py-2.5">
                  <Badge tone={record.type === 'backup' || record.type === 'sql' ? 'warning' : 'neutral'}>
                    {TYPE_LABEL[record.type]}
                    {record.sqlTarget === 'mariadb1011' && ' · MariaDB'}
                  </Badge>
                </td>
                <td className="px-3 py-2.5 text-right tabular-nums text-zinc-700">{formatBytes(record.sizeBytes)}</td>
                <td className="px-3 py-2.5 text-xs text-zinc-600">{formatDate(record.createdAt)}</td>
                <td className="px-3 py-2.5 text-xs text-zinc-600">{record.expiresAt ? formatDate(record.expiresAt) : 'No caduca'}</td>
                <td className="px-5 py-2.5">
                  <div className="flex justify-end gap-1">
                    {record.inUse && <Badge tone="accent">Descargando</Badge>}
                    <LinkButton size="sm" variant="ghost" href={downloadUrl(record.id)} download={record.fileName} icon={<Download className="size-3.5" />}>
                      Descargar
                    </LinkButton>
                    <Button size="sm" variant="ghost" className="text-red-600 hover:bg-red-50" icon={<Trash2 className="size-3.5" />} onClick={() => setTarget(record)} aria-label={`Borrar ${record.fileName}`}>
                      Borrar
                    </Button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ConfirmDialog
        open={target !== null}
        onOpenChange={(open) => !open && setTarget(null)}
        title="¿Borrar esta exportación?"
        description={
          <>
            Se eliminará <span className="font-mono">{target?.fileName}</span> del estudio. No se puede deshacer.
          </>
        }
        confirmLabel="Borrar"
        loading={remove.isPending}
        onConfirm={() => target && remove.mutate({ id: target.id, data: { confirm: true } })}
      />
    </>
  );
}

function StorageCard({ storage }: { storage: StorageInfo }) {
  const toast = useToast();
  const invalidate = useInvalidateStudio();
  const toMiB = (bytes: number) => String(Math.round(bytes / MiB));
  const [form, setForm] = useState({
    perFile: toMiB(storage.limits.perFileBytes),
    total: toMiB(storage.limits.totalBytes),
    reserved: toMiB(storage.limits.reservedFreeBytes),
  });
  useEffect(() => {
    setForm({
      perFile: toMiB(storage.limits.perFileBytes),
      total: toMiB(storage.limits.totalBytes),
      reserved: toMiB(storage.limits.reservedFreeBytes),
    });
  }, [storage.limits.perFileBytes, storage.limits.totalBytes, storage.limits.reservedFreeBytes]);

  const update = useUpdateExportLimits({
    mutation: {
      onSuccess: () => {
        toast.success('Límites guardados');
        void invalidate();
      },
      onError: (error) => toast.error('No se guardaron los límites', errorMessage(error)),
    },
  });

  const values = { perFile: Number(form.perFile), total: Number(form.total), reserved: Number(form.reserved) };
  const inRange = (v: number) => Number.isFinite(v) && v >= 1 && v <= 1024 * 1024;
  const error =
    !inRange(values.perFile) || !inRange(values.total) || !inRange(values.reserved)
      ? 'Cada límite debe estar entre 1 MiB y 1 TiB.'
      : values.perFile > values.total
        ? 'El límite por archivo no puede superar el total.'
        : undefined;
  const percent = Math.min(100, (storage.usedBytes / storage.limits.totalBytes) * 100);

  return (
    <Card title="Espacio de exportaciones" description="Se comprueba antes y durante cada exportación (HTTP 507 si se supera).">
      <div className="mb-1 flex items-baseline justify-between text-sm">
        <span className="font-medium">{formatBytes(storage.usedBytes)} usados</span>
        <span className="text-xs text-zinc-500">de {formatBytes(storage.limits.totalBytes)}</span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-zinc-100" role="progressbar" aria-valuenow={Math.round(percent)} aria-valuemin={0} aria-valuemax={100} aria-label="Uso del espacio de exportaciones">
        <div className={clsx('h-full rounded-full', percent > 85 ? 'bg-red-500' : 'bg-accent')} style={{ width: `${percent}%` }} />
      </div>
      <p className="mt-2 flex items-center gap-1.5 text-xs text-zinc-500">
        <HardDrive className="size-3.5" aria-hidden /> {formatBytes(storage.diskFreeBytes)} libres en disco
      </p>
      <form
        className="mt-4 grid gap-3 sm:grid-cols-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (error) return;
          update.mutate({
            data: { perFileBytes: values.perFile * MiB, totalBytes: values.total * MiB, reservedFreeBytes: values.reserved * MiB },
          });
        }}
      >
        <Field label="Por archivo (MiB)">
          <Input inputMode="numeric" value={form.perFile} onChange={(e) => setForm({ ...form, perFile: e.target.value })} />
        </Field>
        <Field label="Total (MiB)">
          <Input inputMode="numeric" value={form.total} onChange={(e) => setForm({ ...form, total: e.target.value })} />
        </Field>
        <Field label="Libre reservado (MiB)">
          <Input inputMode="numeric" value={form.reserved} onChange={(e) => setForm({ ...form, reserved: e.target.value })} />
        </Field>
        <div className="flex items-center justify-between gap-3 sm:col-span-3">
          <span className="text-xs text-red-600">{error}</span>
          <Button type="submit" size="sm" loading={update.isPending} disabled={Boolean(error)}>
            Guardar límites
          </Button>
        </div>
      </form>
    </Card>
  );
}

function RetentionCard({ days }: { days: number | null }) {
  const toast = useToast();
  const invalidate = useInvalidateStudio();
  const [enabled, setEnabled] = useState(days !== null);
  const [value, setValue] = useState(String(days ?? 30));
  useEffect(() => {
    setEnabled(days !== null);
    setValue(String(days ?? 30));
  }, [days]);
  const update = useUpdateExportRetention({
    mutation: {
      onSuccess: () => {
        toast.success('Retención guardada');
        void invalidate();
      },
      onError: (error) => toast.error('No se guardó la retención', errorMessage(error)),
    },
  });
  const parsed = Number(value);
  const invalid = enabled && (!Number.isInteger(parsed) || parsed < 1 || parsed > 365);

  return (
    <Card title="Retención de copias privadas" description="Solo afecta a copias del CMS y volcados SQL. Cambiarla no acorta las copias ya creadas.">
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (!invalid) update.mutate({ data: { days: enabled ? parsed : null } });
        }}
      >
        <label className="flex items-center justify-between gap-4">
          <span className="text-sm">Borrar automáticamente al caducar</span>
          <Switch.Root
            checked={enabled}
            onCheckedChange={setEnabled}
            className="relative h-5 w-9 rounded-full bg-zinc-300 transition data-[state=checked]:bg-accent"
          >
            <Switch.Thumb className="block size-4 translate-x-0.5 rounded-full bg-white shadow transition data-[state=checked]:translate-x-[18px]" />
          </Switch.Root>
        </label>
        <Field label="Días (1–365)" error={invalid ? 'Indica un número de días entre 1 y 365.' : undefined}>
          <Input inputMode="numeric" value={value} disabled={!enabled} onChange={(e) => setValue(e.target.value)} />
        </Field>
        <div className="flex justify-end">
          <Button type="submit" size="sm" loading={update.isPending} disabled={invalid}>
            Guardar retención
          </Button>
        </div>
      </form>
    </Card>
  );
}

export function ExportsPage() {
  const { data, isLoading, error } = useStudio();
  if (isLoading) return <Spinner />;
  if (error || !data) return <Alert title="No se pudo cargar el estudio">{errorMessage(error)}</Alert>;

  return (
    <>
      <PageHeader title="Exportaciones" description="Paquetes estándar de WordPress listos para instalar, copias privadas y volcados SQL." />
      {data.runtime.state !== 'ready' && (
        <Alert tone="info" className="mb-6">
          Las exportaciones del tema, la copia del CMS y el SQL necesitan WordPress en marcha.
        </Alert>
      )}
      <div className="space-y-6">
        <CreateExports />
        <Card title="Historial" description="Los archivos se guardan en .local/sites/&lt;sitio&gt;/studio/exports (privado, fuera de Git).">
          <ExportsTable exports={data.exports} />
        </Card>
        <div className="grid gap-6 lg:grid-cols-2">
          <StorageCard storage={data.storage} />
          <RetentionCard days={data.retention.days ?? null} />
        </div>
      </div>
    </>
  );
}
