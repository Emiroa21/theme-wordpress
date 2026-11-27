import fs from 'node:fs';
import path from 'node:path';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { CreateExportResponse } from '@workspace/api-zod';

import { mergeUserThemeJson } from '../src/services/theme-sync.js';
import { createTestContext, read, sharedLinter, type TestContext } from './helpers.js';

let ctx: TestContext;
afterEach(() => ctx?.cleanup());
afterAll(() => sharedLinter.dispose());

const MiB = 1024 * 1024;
const GiB = 1024 * MiB;

/** Simula export-sql.php: escribe el parcial en la carpeta temporal compartida. */
function fakeSql(c: TestContext, bytes = 2048) {
  c.runtime.scripts.set('export-sql', (args, paths) => {
    if (bytes > Number(args.maxBytes)) {
      throw Object.assign(new Error('límite'), {});
    }
    fs.writeFileSync(path.join(paths.studioTmpDir, String(args.file)), `-- WordPress Theme Studio SQL dump\n${'x'.repeat(bytes)}\n-- Fin del volcado`);
    return { bytes };
  });
}

function fakeEmptySync(c: TestContext) {
  c.runtime.scripts.set('sync-theme', () => ({ templates: [], parts: [], globalStyles: null, ids: [], warnings: [] }));
}

const leftovers = (c: TestContext) => [
  ...fs.readdirSync(c.paths.studioTmpDir),
  ...fs.readdirSync(c.paths.exportsDir).filter((n) => n.endsWith('.partial')),
];

describe('exportaciones', () => {
  it('crea el ZIP del plugin y lo descarga con su nombre', async () => {
    ctx = createTestContext();
    const res = await ctx.api.post('/api/studio/export').send({ type: 'plugin' });
    expect(res.status).toBe(201);
    expect(CreateExportResponse.safeParse(res.body).success).toBe(true);
    expect(res.body.fileName).toMatch(/^studio-blocks-\d{4}-\d{2}-\d{2}\.zip$/);
    expect(res.body.expiresAt).toBeNull();
    const download = await ctx.api.get(`/api/studio/download/${res.body.id}`).buffer(true).parse((r, cb) => {
      const chunks: Buffer[] = [];
      r.on('data', (c: Buffer) => chunks.push(c));
      r.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(download.status).toBe(200);
    expect(download.headers['content-type']).toBe('application/zip');
    expect(download.headers['content-disposition']).toContain(res.body.fileName);
    const zip = download.body as Buffer;
    expect(zip.subarray(0, 2).toString()).toBe('PK');
    expect(zip.includes(Buffer.from('studio-blocks/studio-blocks.php'))).toBe(true);
    expect(leftovers(ctx)).toEqual([]);
  });

  it('respeta .distignore: sin fuentes de desarrollo, con los bloques compilados', async () => {
    ctx = createTestContext();
    const plugin = path.join(ctx.paths.pluginsDir, 'studio-blocks');
    fs.mkdirSync(path.join(plugin, 'build', 'notice'), { recursive: true });
    fs.writeFileSync(path.join(plugin, 'build', 'notice', 'index.js'), '1');
    fs.writeFileSync(path.join(plugin, 'build', 'notice', 'index.js.map'), '{}');
    const res = await ctx.api.post('/api/studio/export').send({ type: 'plugin' });
    expect(res.status).toBe(201);
    const zip = fs.readFileSync(path.join(ctx.paths.exportsDir, `${res.body.id}.zip`));
    const has = (name: string) => zip.includes(Buffer.from(name));
    expect(has('studio-blocks/build/notice/index.js')).toBe(true);
    expect(has('studio-blocks/blocks/latest-posts/render.php')).toBe(true);
    expect(has('studio-blocks/src/')).toBe(false);
    expect(has('studio-blocks/package.json')).toBe(false);
    expect(has('studio-blocks/tsconfig.json')).toBe(false);
    expect(has('index.js.map')).toBe(false);
    expect(has('.distignore')).toBe(false);
  });

  it('el ZIP del tema sincroniza antes y excluye node_modules', async () => {
    ctx = createTestContext();
    fakeEmptySync(ctx);
    fs.mkdirSync(path.join(ctx.paths.themesDir, 'studio-theme', 'node_modules', 'x'), { recursive: true });
    fs.writeFileSync(path.join(ctx.paths.themesDir, 'studio-theme', 'node_modules', 'x', 'basura.js'), '1');
    const res = await ctx.api.post('/api/studio/export').send({ type: 'theme' });
    expect(res.status).toBe(201);
    expect(ctx.runtime.calls[0]?.script).toBe('sync-theme');
    const zip = fs.readFileSync(path.join(ctx.paths.exportsDir, `${res.body.id}.zip`));
    expect(zip.includes(Buffer.from('studio-theme/theme.json'))).toBe(true);
    expect(zip.includes(Buffer.from('basura.js'))).toBe(false);
  });

  it('copia del CMS: instantánea en sección exclusiva y aviso de privacidad', async () => {
    ctx = createTestContext();
    fs.mkdirSync(path.join(ctx.paths.htdocsDir, 'wp-content', 'database'), { recursive: true });
    fs.writeFileSync(path.join(ctx.paths.htdocsDir, 'wp-content', 'database', '.ht.sqlite'), 'db');
    const res = await ctx.api.post('/api/studio/export').send({ type: 'backup' });
    expect(res.status).toBe(201);
    expect(ctx.runtime.exclusiveCount).toBe(1);
    const zip = fs.readFileSync(path.join(ctx.paths.exportsDir, `${res.body.id}.zip`));
    expect(zip.includes(Buffer.from('LEEME-COPIA-PRIVADA.txt'))).toBe(true);
    expect(zip.includes(Buffer.from('htdocs/wp-content/database/.ht.sqlite'))).toBe(true);
    expect(leftovers(ctx)).toEqual([]);
  });

  it('Puente Sync: ZIP del plugin sin las pruebas; 409 si falta la carpeta', async () => {
    ctx = createTestContext();
    const ok = await ctx.api.post('/api/studio/export').send({ type: 'puente' });
    expect(ok.status).toBe(201);
    const zip = fs.readFileSync(path.join(ctx.paths.exportsDir, `${ok.body.id}.zip`));
    expect(zip.includes(Buffer.from('puente-sync/puente-sync.php'))).toBe(true);
    expect(zip.includes(Buffer.from('puente-sync/tests/'))).toBe(false);
    fs.rmSync(path.join(ctx.paths.pluginsDir, 'puente-sync'), { recursive: true, force: true });
    const missing = await ctx.api.post('/api/studio/export').send({ type: 'puente' });
    expect(missing.status).toBe(409);
    expect(leftovers(ctx)).toEqual([]);
  });

  it('507 EXPORT_SPACE_LIMIT: borra solo lo incompleto y conserva lo anterior', async () => {
    ctx = createTestContext();
    const first = await ctx.api.post('/api/studio/export').send({ type: 'plugin' });
    expect(first.status).toBe(201);
    const limits = await ctx.api
      .put('/api/studio/export-limits')
      .send({ perFileBytes: MiB, totalBytes: MiB, reservedFreeBytes: MiB });
    expect(limits.status).toBe(200);
    fs.writeFileSync(path.join(ctx.paths.pluginsDir, 'studio-blocks', 'grande.bin'), Buffer.alloc(3 * MiB, 7).map(() => Math.floor(Math.random() * 256)));
    const res = await ctx.api.post('/api/studio/export').send({ type: 'plugin' });
    expect(res.status).toBe(507);
    expect(res.body.code).toBe('EXPORT_SPACE_LIMIT');
    expect(leftovers(ctx)).toEqual([]);
    const state = await ctx.api.get('/api/studio');
    expect(state.body.exports).toHaveLength(1);
    expect(fs.existsSync(path.join(ctx.paths.exportsDir, `${first.body.id}.zip`))).toBe(true);
  });

  it('507 si el disco libre está por debajo de la reserva', async () => {
    ctx = createTestContext({ diskFree: 64 * MiB });
    const res = await ctx.api.post('/api/studio/export').send({ type: 'plugin' });
    expect(res.status).toBe(507);
    expect(res.body.details.limit).toBe('reservedFree');
  });

  it('valida los límites: por archivo ≤ total y 1 MB–1 TB', async () => {
    ctx = createTestContext();
    expect((await ctx.api.put('/api/studio/export-limits').send({ perFileBytes: 2 * GiB, totalBytes: GiB, reservedFreeBytes: MiB })).status).toBe(400);
    expect((await ctx.api.put('/api/studio/export-limits').send({ perFileBytes: 10, totalBytes: GiB, reservedFreeBytes: MiB })).status).toBe(400);
  });

  it('SQL: renombra el parcial, aplica retención y caduca sin tocar las exportaciones públicas', async () => {
    ctx = createTestContext();
    fakeSql(ctx);
    await ctx.api.put('/api/studio/export-retention').send({ days: 1 });
    const sql = await ctx.api.post('/api/studio/export').send({ type: 'sql', sqlTarget: 'mariadb1011' });
    expect(sql.status).toBe(201);
    expect(sql.body.fileName).toMatch(/-mariadb\.sql$/);
    expect(sql.body.sqlTarget).toBe('mariadb1011');
    expect(sql.body.expiresAt).not.toBeNull();
    expect(ctx.runtime.calls.at(-1)?.args).toMatchObject({ target: 'mariadb1011' });
    const plugin = await ctx.api.post('/api/studio/export').send({ type: 'plugin' });
    expect(plugin.body.expiresAt).toBeNull();

    // Cambiar la política no acorta copias existentes.
    await ctx.api.put('/api/studio/export-retention').send({ days: null });
    expect(ctx.store.get().exports.find((e) => e.id === sql.body.id)?.expiresAt).toBe(sql.body.expiresAt);

    const removed = ctx.exports.runRetention(Date.now() + 2 * 24 * 3600 * 1000);
    expect(removed).toEqual([sql.body.id]);
    expect(ctx.exports.list().map((e) => e.id)).toEqual([plugin.body.id]);
  });

  it('un error de capacidad nunca dispara la limpieza por retención', async () => {
    ctx = createTestContext();
    fakeSql(ctx);
    await ctx.api.put('/api/studio/export-retention').send({ days: 1 });
    const sql = await ctx.api.post('/api/studio/export').send({ type: 'sql' });
    ctx.store.update((d) => {
      d.exports[0]!.expiresAt = new Date(Date.now() - 1000).toISOString();
      d.limits = { perFileBytes: MiB, totalBytes: MiB, reservedFreeBytes: MiB };
    });
    fs.writeFileSync(path.join(ctx.paths.pluginsDir, 'studio-blocks', 'grande.bin'), Buffer.alloc(3 * MiB).map(() => Math.floor(Math.random() * 256)));
    const res = await ctx.api.post('/api/studio/export').send({ type: 'plugin' });
    expect(res.status).toBe(507);
    expect(ctx.exports.list().map((e) => e.id)).toContain(sql.body.id);
  });

  it('borrado: exige confirmación y devuelve 409 si se está descargando', async () => {
    ctx = createTestContext();
    const created = await ctx.api.post('/api/studio/export').send({ type: 'plugin' });
    const id = created.body.id as string;
    const unconfirmed = await ctx.api.delete(`/api/studio/exports/${id}`).send({ confirm: false });
    expect(unconfirmed.status).toBe(400);
    expect(unconfirmed.body.code).toBe('CONFIRMATION_REQUIRED');
    const release = ctx.exports.pin(id);
    expect((await ctx.api.get('/api/studio')).body.exports[0].inUse).toBe(true);
    const busy = await ctx.api.delete(`/api/studio/exports/${id}`).send({ confirm: true });
    expect(busy.status).toBe(409);
    expect(busy.body.code).toBe('EXPORT_IN_USE');
    release();
    expect((await ctx.api.delete(`/api/studio/exports/${id}`).send({ confirm: true })).status).toBe(204);
    expect(fs.readdirSync(ctx.paths.exportsDir)).toEqual([]);
    expect((await ctx.api.get(`/api/studio/download/${id}`)).status).toBe(404);
  });
});

describe('sincronizar tema', () => {
  it('escribe plantillas, partes y estilos globales y luego limpia los overrides', async () => {
    ctx = createTestContext();
    ctx.runtime.scripts.set('sync-theme', (args) =>
      args.mode === 'clear'
        ? { removed: 2 }
        : {
            templates: [
              { slug: 'index', title: 'Índice', content: '<!-- wp:paragraph -->\n<p>Nuevo</p>\n<!-- /wp:paragraph -->\n', custom: false },
              { slug: 'landing', title: 'Landing', content: '<!-- wp:site-title /-->\n', custom: true },
            ],
            parts: [{ slug: 'sidebar', title: 'Barra', area: 'uncategorized', content: '<!-- wp:site-title /-->\n' }],
            globalStyles: {
              settings: { color: { palette: { theme: [{ slug: 'accent', color: '#ff0000', name: 'Acento' }], custom: [{ slug: 'extra', color: '#00ff00', name: 'Extra' }] } } },
              styles: { color: { background: '#fafafa' } },
            },
            globalStylesId: 9,
            ids: [11, 12, 13],
            warnings: ['El menú 5 no existe; el bloque de navegación queda vacío.'],
          },
    );
    const res = await ctx.api.post('/api/studio/sync');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ templates: ['index', 'landing'], parts: ['sidebar'], globalStyles: true });
    expect(res.body.warnings).toHaveLength(1);
    const dir = path.join(ctx.paths.themesDir, 'studio-theme');
    expect(read(path.join(dir, 'templates', 'index.html'))).toContain('Nuevo');
    const theme = JSON.parse(read(path.join(dir, 'theme.json')));
    expect(theme.settings.color.palette.map((p: { slug: string }) => p.slug)).toEqual(['accent', 'extra']);
    expect(theme.styles.color.background).toBe('#fafafa');
    expect(theme.styles.color.text).toBeDefined();
    expect(theme.templateParts.map((p: { name: string }) => p.name)).toContain('sidebar');
    expect(theme.customTemplates).toContainEqual({ name: 'landing', title: 'Landing' });
    expect(ctx.runtime.calls.at(-1)).toEqual({ script: 'sync-theme', args: { mode: 'clear', ids: [11, 12, 13], globalStylesId: 9 } });
  });

  it('si el marcado no es válido no escribe nada ni limpia la base', async () => {
    ctx = createTestContext();
    ctx.runtime.scripts.set('sync-theme', () => ({
      templates: [{ slug: 'index', content: '<!-- wp:group -->\n' }],
      parts: [],
      ids: [1],
    }));
    const before = read(path.join(ctx.paths.themesDir, 'studio-theme', 'templates', 'index.html'));
    const res = await ctx.api.post('/api/studio/sync');
    expect(res.status).toBe(500);
    expect(res.body.code).toBe('SYNC_FAILED');
    expect(read(path.join(ctx.paths.themesDir, 'studio-theme', 'templates', 'index.html'))).toBe(before);
    expect(ctx.runtime.calls.filter((c) => c.args.mode === 'clear')).toEqual([]);
  });

  it('referencia circular → 409 CIRCULAR_REFERENCE', async () => {
    ctx = createTestContext();
    const { InternalScriptError } = await import('@workspace/wordpress-runtime');
    ctx.runtime.scripts.set('sync-theme', () => {
      throw new InternalScriptError('sync-theme', 'Referencia circular en el bloque reutilizable 4.', 'CIRCULAR_REFERENCE');
    });
    const res = await ctx.api.post('/api/studio/sync');
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('CIRCULAR_REFERENCE');
  });

  it('mergeUserThemeJson respeta presets por origen y sobreescribe estilos', () => {
    const merged = mergeUserThemeJson(
      { version: 3, settings: { color: { palette: [{ slug: 'a', color: '#000' }] } }, styles: { spacing: { padding: '1rem' } } },
      { settings: { color: { palette: { custom: [{ slug: 'b', color: '#fff' }] } } }, styles: { spacing: { margin: '0' } }, isGlobalStylesUserThemeJSON: true },
    ) as Record<string, any>;
    expect(merged.settings.color.palette).toEqual([{ slug: 'a', color: '#000' }, { slug: 'b', color: '#fff' }]);
    expect(merged.styles.spacing).toEqual({ padding: '1rem', margin: '0' });
    expect(merged.isGlobalStylesUserThemeJSON).toBeUndefined();
  });
});
