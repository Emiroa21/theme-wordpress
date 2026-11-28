import { useQueryClient } from '@tanstack/react-query';
import {
  type BlueprintPage,
  getGetBlueprintQueryKey,
  type StudioBlueprint,
  type StudioSettings,
  useGetBlueprint,
  useUpdateBlueprint,
  useUpdateSettings,
} from '@workspace/api-client-react';
import { Plus, Save, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';

import { useToast } from '../components/toast';
import { Badge, Alert, Button, Card, Field, Input, PageHeader, Spinner } from '../components/ui';
import { errorDiagnostics, errorMessage } from '../lib/errors';
import { useAiStatus, useInvalidateStudio, useStudio } from '../lib/studio';

const HEX = /^#[0-9a-fA-F]{6}$/;

function BrandForm({ initial }: { initial: StudioSettings }) {
  const toast = useToast();
  const invalidate = useInvalidateStudio();
  const [form, setForm] = useState(initial);
  useEffect(() => setForm(initial), [initial]);
  const update = useUpdateSettings({
    mutation: {
      onSuccess: () => {
        toast.success('Marca actualizada', 'style.css, theme.json y site.json se escribieron juntos.');
        void invalidate();
      },
      onError: (error) => {
        const diagnostics = errorDiagnostics(error);
        toast.error('No se guardó la marca', diagnostics[0]?.message ?? errorMessage(error));
      },
    },
  });

  const errors: Partial<Record<keyof StudioSettings, string>> = {
    ...(form.studioName.trim() === '' && { studioName: 'Obligatorio' }),
    ...(form.themeName.trim() === '' && { themeName: 'Obligatorio' }),
    ...(form.author.trim() === '' && { author: 'Obligatorio' }),
    ...(!HEX.test(form.accentColor) && { accentColor: 'Usa el formato #RRGGBB' }),
    ...(form.description.length > 500 && { description: 'Máximo 500 caracteres' }),
  };
  const invalid = Object.keys(errors).length > 0;
  const set = (key: keyof StudioSettings) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setForm({ ...form, [key]: e.target.value });

  return (
    <Card title="Marca" description="Se aplica al panel y al tema. Se guarda en una transacción: si algo falla, no queda nada a medias.">
      <form
        className="grid gap-4 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!invalid) update.mutate({ data: form });
        }}
      >
        <Field label="Nombre del estudio" error={errors.studioName}>
          <Input value={form.studioName} maxLength={80} onChange={set('studioName')} />
        </Field>
        <Field label="Nombre del tema" hint="Cabecera «Theme Name» de style.css" error={errors.themeName}>
          <Input value={form.themeName} maxLength={80} onChange={set('themeName')} />
        </Field>
        <Field label="Autor" error={errors.author}>
          <Input value={form.author} maxLength={120} onChange={set('author')} />
        </Field>
        <Field label="Color de acento" hint="Paleta «accent» de theme.json" error={errors.accentColor}>
          <div className="flex gap-2">
            <input
              type="color"
              aria-label="Elegir color de acento"
              value={HEX.test(form.accentColor) ? form.accentColor : '#000000'}
              onChange={set('accentColor')}
              className="h-9 w-12 cursor-pointer rounded-lg border border-zinc-300 bg-white p-1"
            />
            <Input value={form.accentColor} onChange={set('accentColor')} className="font-mono" />
          </div>
        </Field>
        <div className="sm:col-span-2">
          <Field label="Descripción" error={errors.description}>
            <textarea
              value={form.description}
              onChange={set('description')}
              rows={3}
              className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm shadow-sm focus:border-accent focus:outline-none"
            />
          </Field>
        </div>
        <div className="flex justify-end sm:col-span-2">
          <Button type="submit" variant="primary" icon={<Save className="size-4" />} loading={update.isPending} disabled={invalid}>
            Guardar marca
          </Button>
        </div>
      </form>
    </Card>
  );
}

const SLUG = /^[a-z0-9-]+$/;
const PATTERN = /^[a-z0-9-]+\/[a-z0-9-]+$/;
const splitList = (value: string) => value.split(',').map((v) => v.trim()).filter(Boolean);

function validateBlueprint(bp: StudioBlueprint): string[] {
  const problems: string[] = [];
  bp.plugins.forEach((p) => !SLUG.test(p) && problems.push(`Plugin «${p}»: usa minúsculas, números y guiones.`));
  const slugs = new Set<string>();
  bp.pages.forEach((page, i) => {
    if (!SLUG.test(page.slug)) problems.push(`Página ${i + 1}: slug inválido.`);
    if (!page.title.trim()) problems.push(`Página ${i + 1}: falta el título.`);
    if (slugs.has(page.slug)) problems.push(`Página «${page.slug}» repetida.`);
    slugs.add(page.slug);
    (page.patterns ?? []).forEach((p) => !PATTERN.test(p) && problems.push(`Patrón «${p}»: usa tema/patron.`));
  });
  if (bp.reading.showOnFront === 'page' && (!bp.reading.pageOnFront || !slugs.has(bp.reading.pageOnFront))) {
    problems.push('Elige como portada una de las páginas del blueprint.');
  }
  if (bp.reading.postsPerPage < 1 || bp.reading.postsPerPage > 100) problems.push('Entradas por página: entre 1 y 100.');
  return problems;
}

function BlueprintForm({ initial }: { initial: StudioBlueprint }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [bp, setBp] = useState(initial);
  const [pluginsText, setPluginsText] = useState(initial.plugins.join(', '));
  useEffect(() => {
    setBp(initial);
    setPluginsText(initial.plugins.join(', '));
  }, [initial]);
  const update = useUpdateBlueprint({
    mutation: {
      onSuccess: (saved) => {
        queryClient.setQueryData(getGetBlueprintQueryKey(), saved);
        toast.success('Blueprint guardado', 'Se aplicará en la próxima instalación limpia (pnpm wp:reset).');
      },
      onError: (error) => toast.error('No se guardó el blueprint', errorMessage(error)),
    },
  });

  const current: StudioBlueprint = { ...bp, plugins: splitList(pluginsText) };
  const problems = validateBlueprint(current);
  const setPage = (index: number, patch: Partial<BlueprintPage>) =>
    setBp({ ...bp, pages: bp.pages.map((p, i) => (i === index ? { ...p, ...patch } : p)) });

  return (
    <Card
      title="Blueprint de inicialización"
      description="Preset que seed.php aplica al crear o resetear el sitio: plugins, páginas iniciales con patrones y ajustes de lectura. No cambia el sitio actual."
    >
      <form
        className="space-y-5"
        onSubmit={(e) => {
          e.preventDefault();
          if (problems.length === 0) update.mutate({ data: current });
        }}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Título del sitio">
            <Input value={bp.siteTitle ?? ''} maxLength={200} onChange={(e) => setBp({ ...bp, siteTitle: e.target.value || undefined })} />
          </Field>
          <Field label="Descripción corta">
            <Input value={bp.tagline ?? ''} maxLength={300} onChange={(e) => setBp({ ...bp, tagline: e.target.value || undefined })} />
          </Field>
          <Field label="Plugins a activar" hint="Carpetas de wordpress/plugins, separadas por comas">
            <Input value={pluginsText} onChange={(e) => setPluginsText(e.target.value)} className="font-mono" />
          </Field>
          <Field label="Enlaces permanentes">
            <Input value={bp.permalinkStructure ?? '/%postname%/'} onChange={(e) => setBp({ ...bp, permalinkStructure: e.target.value })} className="font-mono" />
          </Field>
        </div>

        <fieldset>
          <legend className="mb-2 text-xs font-medium text-zinc-700">Páginas iniciales</legend>
          {bp.pages.length === 0 && <p className="mb-2 text-xs text-zinc-500">Sin páginas: el sitio arranca vacío.</p>}
          <ul className="space-y-2">
            {bp.pages.map((page, index) => (
              <li key={index} className="grid gap-2 rounded-lg border border-zinc-200 p-3 sm:grid-cols-[8rem_1fr_1.4fr_auto]">
                <Input aria-label="Slug" placeholder="slug" value={page.slug} onChange={(e) => setPage(index, { slug: e.target.value.toLowerCase() })} className="font-mono" />
                <Input aria-label="Título" placeholder="Título" value={page.title} onChange={(e) => setPage(index, { title: e.target.value })} />
                <Input
                  aria-label="Patrones"
                  placeholder="tema/hero, tema/faq"
                  value={(page.patterns ?? []).join(', ')}
                  onChange={(e) => setPage(index, { patterns: splitList(e.target.value) })}
                  className="font-mono"
                />
                <Button variant="ghost" aria-label={`Quitar página ${page.slug || index + 1}`} icon={<Trash2 className="size-4" />} onClick={() => setBp({ ...bp, pages: bp.pages.filter((_, i) => i !== index) })} />
              </li>
            ))}
          </ul>
          <Button size="sm" className="mt-2" icon={<Plus className="size-3.5" />} onClick={() => setBp({ ...bp, pages: [...bp.pages, { slug: '', title: '', patterns: [] }] })}>
            Añadir página
          </Button>
        </fieldset>

        <fieldset className="grid gap-4 sm:grid-cols-3">
          <legend className="mb-2 text-xs font-medium text-zinc-700 sm:col-span-3">Lectura</legend>
          <Field label="La portada muestra">
            <select
              value={bp.reading.showOnFront}
              onChange={(e) => setBp({ ...bp, reading: { ...bp.reading, showOnFront: e.target.value as 'posts' | 'page' } })}
              className="h-9 w-full rounded-lg border border-zinc-300 bg-white px-2 text-sm"
            >
              <option value="posts">Últimas entradas</option>
              <option value="page">Una página estática</option>
            </select>
          </Field>
          <Field label="Página de portada">
            <select
              value={bp.reading.pageOnFront ?? ''}
              disabled={bp.reading.showOnFront !== 'page'}
              onChange={(e) => setBp({ ...bp, reading: { ...bp.reading, pageOnFront: e.target.value || undefined } })}
              className="h-9 w-full rounded-lg border border-zinc-300 bg-white px-2 text-sm disabled:bg-zinc-100"
            >
              <option value="">—</option>
              {bp.pages.filter((p) => p.slug).map((p) => <option key={p.slug} value={p.slug}>{p.title || p.slug}</option>)}
            </select>
          </Field>
          <Field label="Entradas por página">
            <Input
              inputMode="numeric"
              value={String(bp.reading.postsPerPage)}
              onChange={(e) => setBp({ ...bp, reading: { ...bp.reading, postsPerPage: Number(e.target.value) || 0 } })}
            />
          </Field>
        </fieldset>

        {problems.length > 0 && (
          <Alert tone="warning" title="Revisa el blueprint">
            <ul className="list-disc pl-4">
              {problems.map((p) => <li key={p}>{p}</li>)}
            </ul>
          </Alert>
        )}
        <div className="flex justify-end">
          <Button type="submit" variant="primary" icon={<Save className="size-4" />} loading={update.isPending} disabled={problems.length > 0}>
            Guardar blueprint
          </Button>
        </div>
      </form>
    </Card>
  );
}

function AiSettings() {
  const status = useAiStatus();
  if (status.isLoading) return <Spinner />;
  if (!status.data) return <Alert title="No se pudo consultar la IA">{errorMessage(status.error)}</Alert>;
  return (
    <Card
      title="Inteligencia artificial"
      description="Los agentes de «Estudio IA» usan tu cuenta de Anthropic."
      actions={<Badge tone={status.data.configured ? 'success' : 'warning'}>{status.data.configured ? 'Clave configurada' : 'Sin clave'}</Badge>}
    >
      <div className="space-y-2 text-sm text-zinc-700">
        <p>
          Modelo: <code>{status.data.model}</code>. La clave solo la lee la API local: nunca llega al navegador ni a Git.
        </p>
        {!status.data.configured && (
          <ol className="ml-4 list-decimal space-y-1">
            <li>Copia <code>.env.example</code> como <code>.env.local</code> en la raíz del proyecto.</li>
            <li>Escribe tu clave después de <code>ANTHROPIC_API_KEY=</code>.</li>
            <li>Detén y vuelve a arrancar <code>pnpm dev</code>.</li>
          </ol>
        )}
      </div>
    </Card>
  );
}

export function SettingsPage() {
  const studio = useStudio();
  const blueprint = useGetBlueprint();
  return (
    <>
      <PageHeader title="Marca y ajustes" description="Identidad del estudio y del tema, y el preset con el que se inicializa un sitio limpio." />
      <div className="space-y-6">
        <AiSettings />
        {studio.isLoading ? <Spinner /> : studio.data ? <BrandForm initial={studio.data.settings} /> : <Alert>{errorMessage(studio.error)}</Alert>}
        {blueprint.isLoading ? <Spinner /> : blueprint.data ? <BlueprintForm initial={blueprint.data} /> : <Alert title="No se pudo leer el blueprint">{errorMessage(blueprint.error)}</Alert>}
      </div>
    </>
  );
}
