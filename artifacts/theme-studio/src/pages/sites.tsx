import * as Dialog from '@radix-ui/react-dialog';
import {
  getListSitesQueryKey,
  type Site,
  useActivateSite,
  useCreateSite,
  useDeleteSite,
  useListSites,
  useUpdateSite,
} from '@workspace/api-client-react';
import { Check, Package, Pencil, Play, Plus, Sparkles, Trash2 } from 'lucide-react';
import { type FormEvent, type ReactNode, useState } from 'react';
import { Link } from 'wouter';

import { CreateWithAiDialog } from '../components/ai/create-with-ai';
import { ConfirmDialog } from '../components/confirm-dialog';
import { useToast } from '../components/toast';
import { Alert, Badge, Button, Field, Input, PageHeader, Spinner } from '../components/ui';
import { errorMessage } from '../lib/errors';
import { formatDate } from '../lib/format';
import { useInvalidateSites } from '../lib/studio';

function FormDialog({
  title,
  open,
  onOpenChange,
  onSubmit,
  submitLabel,
  loading,
  children,
}: {
  title: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSubmit: () => void;
  submitLabel: string;
  loading: boolean;
  children: ReactNode;
}) {
  const submit = (event: FormEvent) => {
    event.preventDefault();
    onSubmit();
  };
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-zinc-950/40 backdrop-blur-[1px]" />
        <Dialog.Content
          aria-describedby={undefined}
          className="fixed top-1/2 left-1/2 z-50 w-[min(92vw,30rem)] -translate-x-1/2 -translate-y-1/2 rounded-xl bg-white p-6 shadow-xl"
        >
          <Dialog.Title className="text-base font-semibold text-zinc-900">{title}</Dialog.Title>
          <form onSubmit={submit} className="mt-4 space-y-4">
            {children}
            <div className="flex justify-end gap-2 pt-2">
              <Dialog.Close asChild>
                <Button>Cancelar</Button>
              </Dialog.Close>
              <Button type="submit" variant="primary" loading={loading}>
                {submitLabel}
              </Button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function CreateDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const toast = useToast();
  const invalidate = useInvalidateSites();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [color, setColor] = useState('#6d5dfc');
  const create = useCreateSite({
    mutation: {
      onSuccess: (site) => {
        toast.success('Sitio creado', `${site.name} · actívalo para empezar a trabajar en él`);
        setName('');
        setDescription('');
        onOpenChange(false);
        void invalidate();
      },
      onError: (error) => toast.error('No se creó el sitio', errorMessage(error)),
    },
  });
  return (
    <FormDialog
      title="Nuevo sitio"
      open={open}
      onOpenChange={onOpenChange}
      submitLabel="Crear sitio"
      loading={create.isPending}
      onSubmit={() => {
        if (!name.trim()) return;
        create.mutate({
          data: { name: name.trim(), accentColor: color, ...(description.trim() ? { description: description.trim() } : {}) },
        });
      }}
    >
      <Field label="Nombre" hint="De aquí sale el identificador del sitio y de su tema.">
        <Input required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} placeholder="Clínica Dental Sonrisa" />
      </Field>
      <Field label="Descripción">
        <Input maxLength={500} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Qué es el sitio y para quién" />
      </Field>
      <Field label="Color de acento">
        <input type="color" value={color} onChange={(e) => setColor(e.target.value)} className="h-9 w-16 rounded-lg border border-zinc-300 bg-white p-1" />
      </Field>
    </FormDialog>
  );
}

function EditDialog({ site, onClose }: { site: Site; onClose: () => void }) {
  const toast = useToast();
  const invalidate = useInvalidateSites();
  const [name, setName] = useState(site.name);
  const [description, setDescription] = useState(site.description);
  const update = useUpdateSite({
    mutation: {
      onSuccess: () => {
        toast.success('Sitio actualizado');
        onClose();
        void invalidate();
      },
      onError: (error) => toast.error('No se guardaron los cambios', errorMessage(error)),
    },
  });
  return (
    <FormDialog
      title={`Editar «${site.name}»`}
      open
      onOpenChange={(open) => !open && onClose()}
      submitLabel="Guardar"
      loading={update.isPending}
      onSubmit={() => {
        if (name.trim()) update.mutate({ slug: site.slug, data: { name: name.trim(), description } });
      }}
    >
      <Field label="Nombre">
        <Input required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <Field label="Descripción">
        <Input maxLength={500} value={description} onChange={(e) => setDescription(e.target.value)} />
      </Field>
    </FormDialog>
  );
}

function DeleteDialog({ site, onClose }: { site: Site; onClose: () => void }) {
  const toast = useToast();
  const invalidate = useInvalidateSites();
  const [deleteSources, setDeleteSources] = useState(false);
  const remove = useDeleteSite({
    mutation: {
      onSuccess: () => {
        toast.success(deleteSources ? 'Sitio eliminado' : 'Datos locales borrados');
        onClose();
        void invalidate();
      },
      onError: (error) => toast.error('No se pudo borrar', errorMessage(error)),
    },
  });
  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={`Borrar «${site.name}»`}
      description={
        <div className="space-y-3">
          <p>
            Se borran la instalación de WordPress de este sitio, su base de datos, los medios subidos y sus exportaciones. No se
            puede deshacer.
          </p>
          <label className="flex items-start gap-2">
            <input type="checkbox" className="mt-0.5" checked={deleteSources} onChange={(e) => setDeleteSources(e.target.checked)} />
            <span>
              Eliminar también el tema y la configuración (<code>sites/{site.slug}</code>). El sitio desaparece de la lista.
            </span>
          </label>
        </div>
      }
      confirmLabel={deleteSources ? 'Eliminar sitio' : 'Borrar datos'}
      loading={remove.isPending}
      onConfirm={() => remove.mutate({ slug: site.slug, data: { confirm: true, deleteSources } })}
    />
  );
}

export function SitesPage() {
  const toast = useToast();
  const invalidate = useInvalidateSites();
  const sites = useListSites({ query: { queryKey: getListSitesQueryKey() } });
  const [creating, setCreating] = useState(false);
  const [withAi, setWithAi] = useState(false);
  const [editing, setEditing] = useState<Site | null>(null);
  const [deleting, setDeleting] = useState<Site | null>(null);
  const activate = useActivateSite({
    mutation: {
      onSuccess: (site) => {
        toast.success('Sitio activado', `${site.name} · WordPress está arrancando`);
        void invalidate();
      },
      onError: (error) => toast.error('No se pudo activar', errorMessage(error)),
    },
  });

  return (
    <>
      <PageHeader
        title="Sitios"
        description="Cada sitio tiene su propio WordPress, base de datos y tema. Solo uno está en marcha a la vez."
        actions={
          <>
            <Button icon={<Plus className="size-4" />} onClick={() => setCreating(true)}>
              Nuevo sitio
            </Button>
            <Button variant="primary" icon={<Sparkles className="size-4" />} onClick={() => setWithAi(true)}>
              Crear con IA
            </Button>
          </>
        }
      />
      {sites.isLoading && <Spinner />}
      {sites.error && <Alert title="No se pudieron cargar los sitios">{errorMessage(sites.error)}</Alert>}
      <ul className="grid gap-4 md:grid-cols-2">
        {sites.data?.sites.map((site) => (
          <li key={site.slug} className="flex flex-col rounded-xl border border-zinc-200 bg-white p-5 shadow-sm">
            <div className="flex items-center gap-3">
              <span className="size-8 shrink-0 rounded-lg" style={{ backgroundColor: site.accentColor }} aria-hidden />
              <div className="min-w-0 flex-1">
                <h2 className="truncate text-sm font-semibold text-zinc-900">{site.name}</h2>
                <p className="truncate font-mono text-xs text-zinc-500">{site.slug}</p>
              </div>
              {site.active && (
                <Badge tone="success">
                  <Check className="size-3" aria-hidden /> Activo
                </Badge>
              )}
              {!site.installed && !site.active && <Badge>Sin instalar</Badge>}
            </div>
            <p className="mt-3 flex-1 text-sm text-zinc-600">{site.description || 'Sin descripción.'}</p>
            <p className="mt-2 text-xs text-zinc-400">Actualizado: {formatDate(site.updatedAt)}</p>
            <div className="mt-4 flex flex-wrap gap-2">
              {site.active ? (
                <Link
                  href="/exports"
                  className="inline-flex h-8 items-center gap-2 rounded-lg border border-zinc-300 bg-white px-3 text-xs font-medium text-zinc-800 shadow-sm hover:bg-zinc-50"
                >
                  <Package className="size-3.5" aria-hidden /> Exportar
                </Link>
              ) : (
                <Button
                  size="sm"
                  variant="primary"
                  icon={<Play className="size-3.5" />}
                  loading={activate.isPending && activate.variables?.slug === site.slug}
                  disabled={activate.isPending}
                  onClick={() => activate.mutate({ slug: site.slug })}
                >
                  Activar
                </Button>
              )}
              <Button size="sm" variant="ghost" icon={<Pencil className="size-3.5" />} onClick={() => setEditing(site)}>
                Editar
              </Button>
              {!site.active && (
                <Button size="sm" variant="ghost" icon={<Trash2 className="size-3.5" />} onClick={() => setDeleting(site)}>
                  Borrar
                </Button>
              )}
            </div>
          </li>
        ))}
      </ul>
      <CreateDialog open={creating} onOpenChange={setCreating} />
      {withAi && <CreateWithAiDialog open onOpenChange={setWithAi} />}
      {editing && <EditDialog key={editing.slug} site={editing} onClose={() => setEditing(null)} />}
      {deleting && <DeleteDialog key={deleting.slug} site={deleting} onClose={() => setDeleting(null)} />}
    </>
  );
}
