import { betaZodTool } from '@anthropic-ai/sdk/helpers/beta/zod';
import type { BetaRunnableTool } from '@anthropic-ai/sdk/lib/tools/BetaRunnableTool';
import { ToolError } from '@anthropic-ai/sdk/lib/tools/ToolError';
import { type PhpLinter, type StudioPaths, validateBlockMarkup, validateSource } from '@workspace/wordpress-runtime';
import { z } from 'zod';

import { walkFiles } from '../services/project.js';
import { readSourceFile } from '../services/source-files.js';
import type { StudioRuntime } from '../services/types.js';
import type { AgentDefinition, ToolName } from './agents.js';
import type { AgentFiles } from './files.js';
import type { AiAgentId, AiEventType, AiPlanStep } from './types.js';

const MAX_RESULT_CHARS = 60_000;
const READY_WAIT_MS = 90_000;

export interface ToolContext {
  paths: StudioPaths;
  runtime: StudioRuntime;
  linter: PhpLinter;
  files: AgentFiles;
  signal: AbortSignal;
  /** Cuenta la llamada; lanza si se superó el límite de la ejecución. */
  countCall(): void;
  emit(agent: AiAgentId, type: AiEventType, message: string, extra?: { ok?: boolean; path?: string }): void;
  setPlan(steps: AiPlanStep[]): void;
  delegate(agent: Exclude<AiAgentId, 'director'>, task: string): Promise<string>;
}

interface ToolSpec<S extends z.ZodType> {
  description: string;
  input: S;
  /** Tipo y texto del evento que ve el usuario. */
  event: (input: z.infer<S>) => { type: AiEventType; message: string; path?: string };
  run: (input: z.infer<S>) => Promise<string>;
}

const themePath = z.string().min(1).max(200).describe('Ruta relativa al tema, p. ej. templates/index.html');
const slug = z.string().min(1).max(100).describe('Slug en minúsculas, cifras y guiones');
const contentSchema = z.object({
  slug,
  title: z.string().min(1).max(200),
  content: z.string().max(200_000).describe('Marcado de bloques de Gutenberg'),
  status: z.enum(['publish', 'draft']).optional(),
  excerpt: z.string().max(500).optional(),
});

async function waitUntilReady(context: ToolContext): Promise<void> {
  const deadline = Date.now() + READY_WAIT_MS;
  while (context.runtime.getStatus().state === 'starting' && Date.now() < deadline) {
    context.signal.throwIfAborted();
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}

async function content(context: ToolContext, args: Record<string, unknown>): Promise<string> {
  await waitUntilReady(context);
  context.signal.throwIfAborted();
  const { ok: _ok, ...result } = await context.runtime.runScript('content', args);
  return JSON.stringify(result);
}

const decode = (html: string): string =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** Resumen de una página para revisarla sin volcar todo el HTML. */
export function summarizeHtml(html: string): Record<string, unknown> {
  const body = html.replace(/<(script|style|svg)\b[\s\S]*?<\/\1>/gi, ' ');
  const all = (pattern: RegExp) => [...body.matchAll(pattern)];
  const images = all(/<img\b[^>]*>/gi).map((m) => m[0]);
  const links = all(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi);
  const main = /<body\b[^>]*>([\s\S]*)<\/body>/i.exec(body)?.[1] ?? body;
  return {
    title: decode(/<title>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? ''),
    headings: all(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi).map((m) => `h${m[1]}: ${decode(m[2]!)}`).slice(0, 60),
    images: images.length,
    imagesWithoutAlt: images.filter((tag) => !/\balt\s*=/i.test(tag)).length,
    links: links.length,
    emptyLinks: links.filter((m) => !decode(m[2]!) && !/aria-label|<img/i.test(`${m[1]}${m[2]}`)).length,
    metaDescription: /<meta\s+name=["']description["'][^>]*>/i.test(html),
    text: decode(main).slice(0, 6000),
  };
}

function specs(context: ToolContext, agent: AgentDefinition) {
  const define = <S extends z.ZodType>(spec: ToolSpec<S>) => spec;
  const upsert = (type: 'page' | 'post', input: z.infer<typeof contentSchema> & { template?: string }) => {
    const errors = validateBlockMarkup(input.content).filter((d) => d.severity === 'error');
    if (errors.length > 0) {
      throw new Error(`Marcado de bloques inválido:\n${errors.map((d) => `${d.line}: ${d.message}`).join('\n')}`);
    }
    return content(context, { action: 'upsert', type, ...input });
  };

  return {
    list_files: define({
      description: 'Lista los archivos del tema del sitio (escribibles) y del plugin compartido studio-blocks (solo lectura).',
      input: z.object({}),
      event: () => ({ type: 'tool', message: 'Lista los archivos' }),
      run: async () =>
        JSON.stringify({
          theme: walkFiles(context.paths.siteThemeDir),
          'studio-blocks': walkFiles(`${context.paths.pluginsDir}/studio-blocks`),
        }),
    }),
    read_file: define({
      description: 'Lee un archivo de texto del tema (root «theme») o de studio-blocks (root «plugin»).',
      input: z.object({ root: z.enum(['theme', 'plugin']), path: themePath }),
      event: (i) => ({ type: 'tool', message: `Lee ${i.path}`, path: i.path }),
      run: async (i) => readSourceFile(context.paths, i.root, i.path).content,
    }),
    write_file: define({
      description:
        'Crea o reemplaza un archivo del tema con su contenido completo. Se valida antes de guardar y, si hay errores, no se escribe nada.',
      input: z.object({ path: themePath, content: z.string().max(1_000_000) }),
      event: (i) => ({ type: 'file', message: `Escribe ${i.path}`, path: `theme/${i.path}` }),
      run: async (i) => {
        if (agent.writable && !agent.writable.test(i.path)) {
          throw new Error(`Tu función no permite escribir «${i.path}».`);
        }
        return context.files.write(i.path, i.content);
      },
    }),
    delete_file: define({
      description: 'Borra un archivo del tema.',
      input: z.object({ path: themePath }),
      event: (i) => ({ type: 'file', message: `Borra ${i.path}`, path: `theme/${i.path}` }),
      run: (i) => context.files.remove(i.path),
    }),
    validate_all: define({
      description: 'Valida todos los archivos del tema (PHP, JSON, theme.json, marcado de bloques y JS).',
      input: z.object({}),
      event: () => ({ type: 'tool', message: 'Valida el tema' }),
      run: async () => {
        const problems: string[] = [];
        for (const file of walkFiles(context.paths.siteThemeDir)) {
          if (!/\.(php|json|m?js|html)$/.test(file)) continue;
          context.signal.throwIfAborted();
          const source = readSourceFile(context.paths, 'theme', file).content;
          for (const d of await validateSource(file, source, context.linter)) {
            problems.push(`${d.severity} ${file}:${d.line} ${d.message}`);
          }
        }
        return problems.length > 0 ? problems.join('\n') : 'Sin errores ni avisos.';
      },
    }),
    update_brand: define({
      description: 'Cambia el nombre, la descripción, el autor o el color de acento del tema.',
      input: z.object({
        themeName: z.string().min(1).max(80).optional(),
        author: z.string().min(1).max(120).optional(),
        description: z.string().max(500).optional(),
        accentColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
      }),
      event: () => ({ type: 'file', message: 'Actualiza la marca', path: 'site.json' }),
      run: (i) => context.files.updateBrand(JSON.parse(JSON.stringify(i)) as Record<string, string>),
    }),
    list_content: define({
      description: 'Lista las páginas y entradas del sitio, la portada y el título.',
      input: z.object({}),
      event: () => ({ type: 'tool', message: 'Consulta el contenido' }),
      run: () => content(context, { action: 'list' }),
    }),
    upsert_page: define({
      description: 'Crea una página o actualiza la que tenga ese slug (reemplaza título y contenido).',
      input: contentSchema.extend({ template: z.string().max(60).optional() }),
      event: (i) => ({ type: 'content', message: `Guarda la página «${i.title}»` }),
      run: (i) => upsert('page', i),
    }),
    upsert_post: define({
      description: 'Crea una entrada o actualiza la que tenga ese slug.',
      input: contentSchema,
      event: (i) => ({ type: 'content', message: `Guarda la entrada «${i.title}»` }),
      run: (i) => upsert('post', i),
    }),
    set_front_page: define({
      description: 'Usa una página publicada como portada y, opcionalmente, otra como página de entradas.',
      input: z.object({ slug, postsPageSlug: slug.optional() }),
      event: (i) => ({ type: 'content', message: `Portada: ${i.slug}` }),
      run: (i) => content(context, { action: 'front_page', ...i }),
    }),
    set_menu: define({
      description: 'Reemplaza el menú de navegación principal. Cada elemento lleva pageSlug o url.',
      input: z.object({
        items: z
          .array(z.object({ label: z.string().min(1).max(80), pageSlug: slug.optional(), url: z.string().max(500).optional() }))
          .min(1)
          .max(20),
      }),
      event: (i) => ({ type: 'content', message: `Menú con ${i.items.length} enlaces` }),
      run: (i) => content(context, { action: 'menu', ...i }),
    }),
    set_site_identity: define({
      description: 'Cambia el título y el lema del sitio WordPress.',
      input: z.object({ title: z.string().min(1).max(100).optional(), tagline: z.string().max(200).optional() }),
      event: () => ({ type: 'content', message: 'Actualiza el título del sitio' }),
      run: (i) => content(context, { action: 'identity', ...i }),
    }),
    render_page: define({
      description: 'Renderiza una página pública del sitio y devuelve un resumen (título, encabezados, imágenes, enlaces y texto).',
      input: z.object({ path: z.string().min(1).max(300).describe('Ruta que empieza por /, p. ej. /contacto/') }),
      event: (i) => ({ type: 'tool', message: `Renderiza ${i.path}` }),
      run: async (i) => {
        if (!/^\/(?!\/)[A-Za-z0-9\-._~/%?=&]*$/.test(i.path) || /\.\.|wp-admin|wp-login|wp-json/i.test(i.path)) {
          throw new Error('Solo se pueden renderizar páginas públicas del sitio.');
        }
        await waitUntilReady(context);
        const response = await context.runtime.request({ url: `/api/wordpress${i.path}`, method: 'GET' });
        const location = response.headers.location?.[0];
        if (location) return JSON.stringify({ status: response.httpStatusCode, redirectsTo: location });
        const html = new TextDecoder().decode(response.bytes);
        return JSON.stringify({ status: response.httpStatusCode, ...summarizeHtml(html) });
      },
    }),
    update_plan: define({
      description: 'Publica o actualiza el plan que ve el usuario.',
      input: z.object({
        steps: z
          .array(z.object({ title: z.string().min(1).max(160), status: z.enum(['pending', 'in_progress', 'done']) }))
          .min(1)
          .max(15),
      }),
      event: () => ({ type: 'plan', message: 'Actualiza el plan' }),
      run: async (i) => {
        context.setPlan(i.steps);
        return 'Plan actualizado.';
      },
    }),
    delegate: define({
      description:
        'Encarga una tarea a otro agente y devuelve su informe. El agente no ve esta conversación: el encargo debe incluir todo el contexto.',
      input: z.object({
        agent: z.enum(['designer', 'builder', 'writer', 'reviewer']),
        task: z.string().min(1).max(8000),
      }),
      event: (i) => ({ type: 'delegate', message: `Encarga a ${i.agent}: ${i.task.slice(0, 300)}` }),
      run: (i) => context.delegate(i.agent, i.task),
    }),
  } satisfies Record<ToolName, ToolSpec<never> | object>;
}

/** Herramientas de un agente, con límite de llamadas, eventos y errores legibles. */
export function buildTools(context: ToolContext, agent: AgentDefinition): BetaRunnableTool<unknown>[] {
  const available = specs(context, agent);
  return agent.tools.map((name) => {
    const spec = available[name] as unknown as ToolSpec<z.ZodType>;
    return betaZodTool({
      name,
      description: spec.description,
      inputSchema: spec.input,
      eager_input_streaming: true,
      run: async (input) => {
        const event = spec.event(input);
        try {
          context.signal.throwIfAborted();
          context.countCall();
          // La delegación se anuncia antes: dura lo que tarde el otro agente.
          if (event.type === 'delegate') context.emit(agent.id, event.type, event.message);
          const result = await spec.run(input);
          if (event.type !== 'delegate') {
            context.emit(agent.id, event.type, event.message, { ok: true, ...(event.path ? { path: event.path } : {}) });
          }
          return result.length > MAX_RESULT_CHARS ? `${result.slice(0, MAX_RESULT_CHARS)}\n…(recortado)` : result;
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          context.emit(agent.id, 'error', `${event.message}: ${message.slice(0, 600)}`, { ok: false });
          throw new ToolError(message);
        }
      },
    }) as BetaRunnableTool<unknown>;
  });
}
