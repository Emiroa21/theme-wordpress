import * as Dialog from '@radix-ui/react-dialog';
import { useActivateSite, useCreateAiThread, useCreateSite, useSendAiMessage } from '@workspace/api-client-react';
import { Sparkles } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { useLocation } from 'wouter';

import { errorMessage } from '../../lib/errors';
import { useAiStatus, useInvalidateSites } from '../../lib/studio';
import { useToast } from '../toast';
import { Alert, Button, Field, Input } from '../ui';

const TONES = ['Cercano', 'Profesional', 'Elegante', 'Divertido', 'Técnico'];

interface Brief {
  name: string;
  business: string;
  description: string;
  tone: string;
  color: string;
}

/** Primer mensaje para el Director, a partir del formulario. */
export function firstMessage({ name, business, description, tone, color }: Brief): string {
  return [
    `Construye desde cero el sitio «${name}».`,
    `Tipo de negocio: ${business}`,
    `Descripción: ${description}`,
    `Tono: ${tone.toLowerCase()}`,
    `Color de acento: ${color}`,
    'Quiero diseño propio, portada, las páginas necesarias, menú de navegación y una revisión final.',
  ].join('\n');
}

/** Crea un sitio, lo activa y encarga su construcción al Director. */
export function CreateWithAiDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const toast = useToast();
  const invalidate = useInvalidateSites();
  const [, navigate] = useLocation();
  const status = useAiStatus();
  const [brief, setBrief] = useState<Brief>({ name: '', business: '', description: '', tone: TONES[0]!, color: '#6d5dfc' });
  const [working, setWorking] = useState(false);
  const createSite = useCreateSite();
  const activate = useActivateSite();
  const createThread = useCreateAiThread();
  const send = useSendAiMessage();

  const set = (patch: Partial<Brief>) => setBrief((current) => ({ ...current, ...patch }));
  const blocker = !status.data
    ? null
    : !status.data.configured
      ? 'Falta la clave de Anthropic: añade ANTHROPIC_API_KEY en .env.local y reinicia pnpm dev.'
      : status.data.activeRunId
        ? 'Hay una ejecución de IA en curso. Espera a que termine o cancélala.'
        : null;
  const complete = brief.name.trim() && brief.business.trim() && brief.description.trim();

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!complete || blocker || working) return;
    setWorking(true);
    let created: string | null = null;
    try {
      const site = await createSite.mutateAsync({
        data: { name: brief.name.trim(), description: brief.description.trim().slice(0, 500), accentColor: brief.color },
      });
      created = site.name;
      await activate.mutateAsync({ slug: site.slug });
      const thread = await createThread.mutateAsync({ data: { title: `Construir ${site.name}`.slice(0, 120) } });
      await send.mutateAsync({ threadId: thread.id, data: { text: firstMessage(brief), agent: 'director' } });
      await invalidate();
      onOpenChange(false);
      navigate(`/ai?thread=${thread.id}`);
    } catch (error) {
      toast.error(
        created ? `El sitio «${created}» se creó, pero la IA no arrancó` : 'No se creó el sitio',
        errorMessage(error),
      );
      await invalidate();
      if (created) onOpenChange(false);
    } finally {
      setWorking(false);
    }
  };

  return (
    <Dialog.Root open={open} onOpenChange={(next) => !working && onOpenChange(next)}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-zinc-950/40 backdrop-blur-[1px]" />
        <Dialog.Content className="fixed top-1/2 left-1/2 z-50 max-h-[90vh] w-[min(92vw,32rem)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-xl bg-white p-6 shadow-xl">
          <Dialog.Title className="text-base font-semibold text-zinc-900">Crear sitio con IA</Dialog.Title>
          <Dialog.Description className="mt-1 text-sm text-zinc-500">
            Se crea el sitio, se activa y el Director coordina a los agentes. Consume tokens de tu cuenta de Anthropic.
          </Dialog.Description>
          <form onSubmit={(e) => void submit(e)} className="mt-4 space-y-4">
            {blocker && <Alert tone="warning">{blocker}</Alert>}
            <Field label="Nombre del sitio">
              <Input required maxLength={80} value={brief.name} onChange={(e) => set({ name: e.target.value })} placeholder="Café La Esquina" />
            </Field>
            <Field label="Tipo de negocio">
              <Input required maxLength={120} value={brief.business} onChange={(e) => set({ business: e.target.value })} placeholder="Cafetería de barrio" />
            </Field>
            <Field label="Descripción" hint="Qué ofrece, para quién y qué páginas necesitas.">
              <textarea
                required
                rows={4}
                maxLength={4000}
                value={brief.description}
                onChange={(e) => set({ description: e.target.value })}
                className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm shadow-sm focus:border-accent focus:outline-none"
              />
            </Field>
            <div className="flex flex-wrap gap-4">
              <Field label="Tono">
                <select value={brief.tone} onChange={(e) => set({ tone: e.target.value })} className="h-9 rounded-lg border border-zinc-300 bg-white px-2 text-sm">
                  {TONES.map((tone) => (
                    <option key={tone}>{tone}</option>
                  ))}
                </select>
              </Field>
              <Field label="Color de acento">
                <input type="color" value={brief.color} onChange={(e) => set({ color: e.target.value })} className="h-9 w-16 rounded-lg border border-zinc-300 bg-white p-1" />
              </Field>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Dialog.Close asChild>
                <Button disabled={working}>Cancelar</Button>
              </Dialog.Close>
              <Button type="submit" variant="primary" icon={<Sparkles className="size-4" />} loading={working} disabled={!complete || Boolean(blocker)}>
                Crear y construir
              </Button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
