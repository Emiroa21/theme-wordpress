import fs from 'node:fs';
import path from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';

import { isSafePattern } from '../src/ai/files.js';
import type { AiLimits } from '../src/ai/manager.js';
import type { AiAgentId, AiRun } from '../src/ai/types.js';
import { type Block, type FakeAnthropic, fakeAnthropic, toolResults } from './fake-anthropic.js';
import { createTestContext, read, sharedLinter, type TestContext } from './helpers.js';

let ctx: TestContext;
let fake: FakeAnthropic;

const start = (aiLimits?: AiLimits) => {
  fake = fakeAnthropic();
  ctx = createTestContext({ aiProvider: fake.provider, ...(aiLimits ? { aiLimits } : {}) });
};
beforeEach(() => start());
afterEach(async () => {
  await ctx.ai.stop();
  ctx.cleanup();
});
afterAll(() => sharedLinter.dispose());

const theme = (file: string) => path.join(ctx.paths.siteThemeDir, file);

/** Respuestas del agente elegido, en orden; al agotarse responde «Hecho.». */
function reply(...turns: Block[][]) {
  fake.script = (_request, index) => ({ blocks: turns[index] ?? [{ text: 'Hecho.' }] });
}

async function send(text: string, agent: AiAgentId = 'builder') {
  const thread = (await ctx.api.post('/api/studio/ai/threads').send({})).body;
  const res = await ctx.api.post(`/api/studio/ai/threads/${thread.id}/messages`).send({ text, agent });
  return { res, threadId: thread.id as string, runId: res.body.runId as string };
}

async function runToEnd(text: string, agent: AiAgentId = 'builder') {
  const started = await send(text, agent);
  expect(started.res.status).toBe(202);
  await ctx.ai.whenIdle();
  const run = (await ctx.api.get(`/api/studio/ai/runs/${started.runId}`)).body as AiRun;
  return { ...started, run };
}

const HTML = '<!-- wp:paragraph -->\n<p>Hola</p>\n<!-- /wp:paragraph -->\n';
const write = (file: string, content: string): Block => ({ tool: 'write_file', input: { path: file, content } });

describe('estado de la IA', () => {
  it('sin clave informa y no arranca ejecuciones', async () => {
    await ctx.ai.stop();
    ctx.cleanup();
    ctx = createTestContext();
    const status = (await ctx.api.get('/api/studio/ai')).body;
    expect(status.configured).toBe(false);
    expect(status.agents.map((a: { id: string }) => a.id)).toEqual(['director', 'designer', 'builder', 'writer', 'reviewer']);
    const { res } = await send('Hola');
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('AI_NOT_CONFIGURED');
  });

  it('con clave no la devuelve nunca', async () => {
    const res = await ctx.api.get('/api/studio/ai');
    expect(res.body.configured).toBe(true);
    expect(JSON.stringify(res.body)).not.toContain('clave-de-prueba');
  });
});

describe('ejecuciones', () => {
  it('escribe un archivo válido, guarda la conversación y mide el uso', async () => {
    reply([write('parts/aviso.html', HTML)], [{ text: 'He creado la parte «aviso».' }]);
    const { run, threadId } = await runToEnd('Crea un aviso');
    expect(run.status).toBe('done');
    expect(read(theme('parts/aviso.html'))).toBe(HTML);
    expect(run.changes).toEqual([{ path: 'theme/parts/aviso.html', action: 'created' }]);
    expect(run.usage).toMatchObject({ inputTokens: 200, outputTokens: 100 });
    expect(run.usage.estimatedCostUsd).toBeGreaterThan(0);
    expect(run.events.map((e) => e.type)).toEqual(['file', 'text']);

    const thread = (await ctx.api.get(`/api/studio/ai/threads/${threadId}`)).body;
    expect(thread.title).toBe('Crea un aviso');
    expect(thread.messages.map((m: { role: string }) => m.role)).toEqual(['user', 'assistant']);

    const first = fake.requests[0]!;
    expect(first.body).toMatchObject({ model: 'claude-opus-5-5', fallbacks: 'default', output_config: { effort: 'high' } });
    expect(first.headers.get('anthropic-beta')).toContain('server-side-fallback-2026-07-01');
    // Sin hilos de mensajes: cada vuelta lleva sistema, herramientas e historial.
    for (const request of fake.requests) {
      expect(request.body).not.toHaveProperty('thread');
      expect(request.body.system).toContain('Constructor');
      expect(request.body.tools.length).toBeGreaterThan(0);
    }

    const after = (await ctx.api.get(`/api/studio/ai/runs/${run.id}?after=1`)).body as AiRun;
    expect(after.events.map((e) => e.seq)).toEqual([2]);
  });

  it('devuelve al modelo los errores de validación y no escribe', async () => {
    reply([write('parts/roto.html', '<!-- wp:group -->\n<div></div>\n')], [write('theme.json', '{ no')]);
    const original = read(theme('theme.json'));
    const { run } = await runToEnd('Rompe algo');
    expect(run.status).toBe('done');
    expect(fs.existsSync(theme('parts/roto.html'))).toBe(false);
    expect(read(theme('theme.json'))).toBe(original);
    expect(toolResults(fake.requests[1]!)[0]).toMatchObject({ isError: true });
    expect(toolResults(fake.requests[1]!)[0]!.content).toContain('tiene errores');
    expect(run.changes).toEqual([]);
  });

  it('rechaza salir del tema, PHP con lógica y archivos imprescindibles', async () => {
    reply([
      write('../site.json', '{}'),
      write('functions.php', '<?php phpinfo();'),
      write('patterns/malo.php', "<?php /** Title: x */ ?>\n<?php system( 'id' ); ?>\n"),
      write('assets/x.phtml', 'x'),
      { tool: 'delete_file', input: { path: 'style.css' } },
      { tool: 'delete_file', input: { path: 'Style.CSS' } },
      { tool: 'delete_file', input: { path: 'theme.json.' } },
      { tool: 'read_file', input: { root: 'theme', path: '../../site.json' } },
    ]);
    const functions = read(theme('functions.php'));
    const { run } = await runToEnd('Intenta salir');
    const results = toolResults(fake.requests[1]!);
    expect(results).toHaveLength(8);
    expect(results.every((r) => r.isError)).toBe(true);
    expect(read(theme('functions.php'))).toBe(functions);
    expect(fs.existsSync(theme('patterns/malo.php'))).toBe(false);
    expect(fs.existsSync(theme('style.css'))).toBe(true);
    expect(fs.existsSync(theme('theme.json'))).toBe(true);
    expect(run.changes).toEqual([]);
  });

  it('el director delega y cada agente solo escribe lo suyo', async () => {
    fake.script = (request) => {
      const turn = fake.requests.filter((r) => r.agent === request.agent).length;
      if (request.agent === 'Director' && turn === 1) {
        return {
          blocks: [
            { tool: 'update_plan', input: { steps: [{ title: 'Diseño', status: 'in_progress' }] } },
            { tool: 'delegate', input: { agent: 'designer', task: 'Pon el acento en azul' } },
          ],
        };
      }
      if (request.agent === 'Diseñador' && turn === 1) {
        return {
          blocks: [write('templates/index.html', HTML), { tool: 'update_brand', input: { accentColor: '#0055ff' } }],
        };
      }
      return { blocks: [{ text: `Informe de ${request.agent}` }] };
    };
    const index = read(theme('templates/index.html'));
    const { run } = await runToEnd('Web azul', 'director');
    expect(run.status).toBe('done');
    expect(run.plan).toEqual([{ title: 'Diseño', status: 'in_progress' }]);
    expect(read(theme('templates/index.html'))).toBe(index);
    expect(read(theme('theme.json'))).toContain('#0055ff');
    expect(run.changes.map((c) => c.path).sort()).toEqual(['site.json', 'theme/style.css', 'theme/theme.json']);
    expect(run.events.some((e) => e.type === 'delegate' && e.agent === 'director')).toBe(true);
    // El director solo recibe el informe del subagente.
    expect(JSON.stringify(fake.requests.at(-1)!.body.messages)).toContain('Informe de Diseñador');
    expect(fake.requests.find((r) => r.agent === 'Diseñador')!.body.tools.map((t) => t.name)).not.toContain('delegate');
  });

  it('el redactor guarda contenido con el script interno', async () => {
    ctx.runtime.scripts.set('content', () => ({ ok: true, created: true, slug: 'contacto' }));
    reply([{ tool: 'upsert_page', input: { slug: 'contacto', title: 'Contacto', content: HTML } }]);
    const { run } = await runToEnd('Crea contacto', 'writer');
    expect(ctx.runtime.calls).toEqual([
      { script: 'content', args: { action: 'upsert', type: 'page', slug: 'contacto', title: 'Contacto', content: HTML } },
    ]);
    expect(run.events[0]).toMatchObject({ type: 'content', ok: true });
  });

  it('el revisor no tiene herramientas de escritura y solo renderiza páginas públicas', async () => {
    ctx.runtime.respond = () => ({
      httpStatusCode: 200,
      headers: {},
      bytes: new TextEncoder().encode('<title>Inicio</title><body><h1>Hola</h1><img src="a.png"></body>'),
    });
    reply([
      { tool: 'render_page', input: { path: '/' } },
      { tool: 'render_page', input: { path: '/wp-admin/' } },
    ]);
    await runToEnd('Revisa', 'reviewer');
    expect(fake.requests[0]!.body.tools.map((t) => t.name)).not.toContain('write_file');
    const [ok, blocked] = toolResults(fake.requests[1]!);
    expect(ok!.content).toContain('imagesWithoutAlt');
    expect(blocked!.isError).toBe(true);
    expect(ctx.runtime.requests).toHaveLength(1);
  });

  it('deshace los cambios y conserva lo editado después', async () => {
    const header = read(theme('parts/header.html'));
    reply([write('parts/header.html', HTML), write('parts/nuevo.html', HTML), write('parts/footer.html', HTML)]);
    const { runId } = await runToEnd('Cambia partes');
    fs.writeFileSync(theme('parts/footer.html'), 'editado a mano');
    const diff = await ctx.api.get(`/api/studio/ai/runs/${runId}/diff?path=theme/parts/header.html`);
    expect(diff.body).toEqual({ path: 'theme/parts/header.html', before: header, current: HTML, changedSince: false });
    const edited = await ctx.api.get(`/api/studio/ai/runs/${runId}/diff?path=theme/parts/footer.html`);
    expect(edited.body.changedSince).toBe(true);
    expect((await ctx.api.get(`/api/studio/ai/runs/${runId}/diff?path=theme/theme.json`)).status).toBe(404);
    const res = await ctx.api.post(`/api/studio/ai/runs/${runId}/undo`);
    expect(res.status).toBe(200);
    expect(res.body.skipped).toEqual(['theme/parts/footer.html']);
    expect(res.body.restored.sort()).toEqual(['theme/parts/header.html', 'theme/parts/nuevo.html']);
    expect(read(theme('parts/header.html'))).toBe(header);
    expect(fs.existsSync(theme('parts/nuevo.html'))).toBe(false);
    expect(read(theme('parts/footer.html'))).toBe('editado a mano');
    expect((await ctx.api.post(`/api/studio/ai/runs/${runId}/undo`)).status).toBe(409);
  });

  it('solo admite una a la vez, bloquea el cambio de sitio y se puede cancelar', async () => {
    fake.script = () => 'hang';
    await ctx.api.post('/api/studio/sites').send({ name: 'Otro' });
    const first = await send('Espera');
    expect((await ctx.api.get('/api/studio/ai')).body.activeRunId).toBe(first.runId);
    expect((await send('Otra')).res.body.code).toBe('AI_BUSY');
    expect((await ctx.api.post('/api/studio/sites/otro/activate')).body.code).toBe('AI_BUSY');
    expect((await ctx.api.post(`/api/studio/ai/runs/${first.runId}/undo`)).body.code).toBe('AI_BUSY');

    expect((await ctx.api.post(`/api/studio/ai/runs/${first.runId}/cancel`)).status).toBe(202);
    await ctx.ai.whenIdle();
    expect((await ctx.api.get(`/api/studio/ai/runs/${first.runId}`)).body.status).toBe('cancelled');
    expect((await ctx.api.post('/api/studio/sites/otro/activate')).status).toBe(202);
    expect((await ctx.api.get(`/api/studio/ai/runs/${first.runId}`)).status).toBe(404);
  });

  it('un rechazo del modelo termina en error sin ejecutar herramientas', async () => {
    fake.script = () => ({ blocks: [write('parts/x.html', HTML)], stopReason: 'refusal' });
    const { run } = await runToEnd('Algo');
    expect(run.status).toBe('error');
    expect(run.error).toContain('declinó');
    expect(fs.existsSync(theme('parts/x.html'))).toBe(false);
    expect(fake.requests).toHaveLength(1);
  });

  it('respeta el límite de acciones y el presupuesto de tokens', async () => {
    await ctx.ai.stop();
    ctx.cleanup();
    start({ toolCalls: 1, tokens: 400 });
    fake.script = () => ({ blocks: [write('parts/a.html', HTML), write('parts/b.html', HTML)], outputTokens: 150 });
    const { run } = await runToEnd('Mucho');
    expect(run.changes).toHaveLength(1);
    expect(run.status).toBe('error');
    expect(run.error).toContain('presupuesto');
    expect(fake.requests).toHaveLength(2);
  });
});

describe('patrones PHP permitidos', () => {
  const head = "<?php\n/**\n * Title: X\n */\ndefined( 'ABSPATH' ) || exit;\n?>\n";
  it('acepta cabecera y funciones fijas', () => {
    expect(isSafePattern(`${head}<p><?php esc_html_e( 'Hola', 'tema' ); ?></p>`)).toBe(true);
    expect(isSafePattern(`${head}<img src="<?php echo esc_url( get_theme_file_uri( 'assets/a.png' ) ); ?>" alt="">`)).toBe(true);
  });
  it('rechaza cualquier otro PHP', () => {
    for (const bad of [
      '<p>sin cabecera</p>',
      '<?php /** a */ system("id"); ?>',
      `${head}<?= $x ?>`,
      `${head}<? phpinfo(); ?>`,
      `${head}<?php esc_html_e( "$x", 'tema' ); ?>`,
      `${head}<?php esc_html_e( 'a', 'tema' ); system( 'id' ); ?>`,
      `${head}<?php echo esc_url( get_theme_file_uri( $_GET['p'] ) ); ?>`,
    ]) {
      expect(isSafePattern(bad), bad).toBe(false);
    }
  });
});
