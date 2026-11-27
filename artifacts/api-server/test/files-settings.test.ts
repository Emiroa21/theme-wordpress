import fs from 'node:fs';
import path from 'node:path';
import { afterAll, afterEach, describe, expect, it } from 'vitest';

import { writeBatchAtomic } from '../src/services/fs-atomic.js';
import { createTestContext, read, sharedLinter, type TestContext } from './helpers.js';

let ctx: TestContext;
afterEach(() => ctx?.cleanup());
afterAll(() => sharedLinter.dispose());

const themeFile = (c: TestContext, rel: string) => path.join(c.paths.themesDir, 'studio-theme', rel);

describe('código fuente', () => {
  it('lista los árboles del tema y del plugin', async () => {
    ctx = createTestContext();
    const res = await ctx.api.get('/api/studio/files');
    expect(res.status).toBe(200);
    expect(res.body.trees.map((t: { root: string }) => t.root)).toEqual(['theme', 'plugin']);
    const names = JSON.stringify(res.body.trees[0].nodes);
    expect(names).toContain('templates/index.html');
  });

  it('lee un archivo con sha256 y lenguaje', async () => {
    ctx = createTestContext();
    const res = await ctx.api.get('/api/studio/file?root=theme&path=theme.json');
    expect(res.status).toBe(200);
    expect(res.body.language).toBe('json');
    expect(res.body.sha256).toMatch(/^[a-f0-9]{64}$/);
  });

  it('impide salir de la carpeta (path traversal y enlaces simbólicos)', async () => {
    ctx = createTestContext();
    for (const bad of ['../../package.json', '..%2F..%2Fpackage.json', '/etc/passwd', '.git/config']) {
      const res = await ctx.api.get(`/api/studio/file?root=theme&path=${bad}`);
      expect([400, 403]).toContain(res.status);
    }
    const outside = path.join(ctx.root, 'secreto.txt');
    fs.writeFileSync(outside, 'no');
    let linked = false;
    try {
      fs.symlinkSync(outside, themeFile(ctx, 'enlace.txt'));
      linked = true;
    } catch {
      // Windows sin permiso para enlaces simbólicos: se omite esta parte.
    }
    if (linked) {
      const res = await ctx.api.get('/api/studio/file?root=theme&path=enlace.txt');
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('PATH_OUTSIDE_ROOT');
    }
  });

  it('valida en seco sin escribir', async () => {
    ctx = createTestContext();
    const res = await ctx.api
      .post('/api/studio/file/validate')
      .send({ root: 'theme', path: 'templates/x.html', content: '<!-- wp:group -->\n<div></div>\n' });
    expect(res.status).toBe(200);
    expect(res.body.valid).toBe(false);
    expect(res.body.diagnostics[0].source).toBe('block-markup');
    expect(fs.existsSync(themeFile(ctx, 'templates/x.html'))).toBe(false);
  });

  it('no guarda PHP inválido (422) y no toca el archivo', async () => {
    ctx = createTestContext();
    const file = path.join(ctx.paths.pluginsDir, 'studio-blocks', 'studio-blocks.php');
    const before = read(file);
    const { body } = await ctx.api.get('/api/studio/file?root=plugin&path=studio-blocks.php');
    const res = await ctx.api
      .put('/api/studio/file')
      .send({ root: 'plugin', path: 'studio-blocks.php', content: '<?php\nif ( {\n', expectedSha256: body.sha256 });
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('VALIDATION_FAILED');
    expect(res.body.diagnostics[0]).toMatchObject({ source: 'php', line: 2 });
    expect(read(file)).toBe(before);
  });

  it('guarda con control de concurrencia por sha256 (409 si cambió)', async () => {
    ctx = createTestContext();
    const { body } = await ctx.api.get('/api/studio/file?root=theme&path=parts/footer.html');
    const content = '<!-- wp:paragraph -->\n<p>Pie</p>\n<!-- /wp:paragraph -->\n';
    const ok = await ctx.api
      .put('/api/studio/file')
      .send({ root: 'theme', path: 'parts/footer.html', content, expectedSha256: body.sha256 });
    expect(ok.status).toBe(200);
    expect(read(themeFile(ctx, 'parts/footer.html'))).toBe(content);
    const stale = await ctx.api
      .put('/api/studio/file')
      .send({ root: 'theme', path: 'parts/footer.html', content: 'x', expectedSha256: body.sha256 });
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe('FILE_CHANGED');
    const created = await ctx.api
      .put('/api/studio/file')
      .send({ root: 'theme', path: 'patterns/nuevo.php', content: '<?php\n/**\n * Title: Nuevo\n */\n', expectedSha256: null });
    expect(created.status).toBe(200);
  });
});

describe('marca / ajustes', () => {
  const settings = {
    studioName: 'Mi Estudio',
    themeName: 'Tema Cliente',
    author: 'Agencia */ <b>',
    description: 'Una línea\ncon salto',
    accentColor: '#112233',
  };

  it('escribe style.css, theme.json y studio.config.json juntos', async () => {
    ctx = createTestContext();
    const res = await ctx.api.put('/api/studio/settings').send(settings);
    expect(res.status).toBe(200);
    const style = read(themeFile(ctx, 'style.css'));
    expect(style).toMatch(/^Theme Name: Tema Cliente$/m);
    expect(style).toMatch(/^Author: Agencia  <b>$/m);
    expect(style).toMatch(/^Description: Una línea con salto$/m);
    // El «*/» del autor se eliminó: la cabecera sigue cerrándose después de Description.
    expect(style.indexOf('*/')).toBeGreaterThan(style.indexOf('Description:'));
    const theme = JSON.parse(read(themeFile(ctx, 'theme.json')));
    expect(theme.settings.color.palette.find((p: { slug: string }) => p.slug === 'accent').color).toBe('#112233');
    expect(JSON.parse(read(ctx.paths.configFile)).studioName).toBe('Mi Estudio');
    expect((await ctx.api.get('/api/studio')).body.activity[0].message).toBe('Marca actualizada');
  });

  it('rechaza colores inválidos (400) y no escribe nada si theme.json está roto (422)', async () => {
    ctx = createTestContext();
    expect((await ctx.api.put('/api/studio/settings').send({ ...settings, accentColor: 'rojo' })).status).toBe(400);
    fs.writeFileSync(themeFile(ctx, 'theme.json'), '{ roto');
    const styleBefore = read(themeFile(ctx, 'style.css'));
    const configBefore = read(ctx.paths.configFile);
    const res = await ctx.api.put('/api/studio/settings').send(settings);
    expect(res.status).toBe(422);
    expect(read(themeFile(ctx, 'style.css'))).toBe(styleBefore);
    expect(read(ctx.paths.configFile)).toBe(configBefore);
  });

  it('la transacción por lotes revierte si falla a mitad', () => {
    ctx = createTestContext();
    const a = path.join(ctx.root, 'a.txt');
    const b = path.join(ctx.root, 'b.txt');
    const c = path.join(ctx.root, 'c.txt');
    fs.writeFileSync(a, 'A0');
    fs.writeFileSync(b, 'B0');
    let renames = 0;
    expect(() =>
      writeBatchAtomic(
        [
          { file: a, contents: 'A1' },
          { file: c, contents: 'C1' },
          { file: b, contents: 'B1' },
        ],
        {
          rename: (from, to) => {
            renames += 1;
            if (renames === 3) throw new Error('disco lleno');
            fs.renameSync(from, to);
          },
        },
      ),
    ).toThrow('disco lleno');
    expect(read(a)).toBe('A0');
    expect(read(b)).toBe('B0');
    expect(fs.existsSync(c)).toBe(false);
    expect(fs.readdirSync(ctx.root).filter((n) => /\.(partial|bak)$/.test(n))).toEqual([]);
  });
});

describe('blueprint y vista previa', () => {
  it('valida y guarda el blueprint; la vista previa ofrece sus páginas', async () => {
    ctx = createTestContext();
    const bad = await ctx.api.put('/api/studio/blueprint').send({
      version: 1,
      plugins: [],
      pages: [{ slug: 'inicio', title: 'Inicio' }],
      reading: { showOnFront: 'page', pageOnFront: 'otra', postsPerPage: 5 },
    });
    expect(bad.status).toBe(400);
    const good = await ctx.api.put('/api/studio/blueprint').send({
      version: 1,
      plugins: ['studio-blocks'],
      pages: [
        { slug: 'inicio', title: 'Inicio' },
        { slug: 'contacto', title: 'Contacto' },
      ],
      reading: { showOnFront: 'page', pageOnFront: 'inicio', postsPerPage: 5 },
    });
    expect(good.status).toBe(200);
    expect(JSON.parse(read(ctx.paths.blueprintFile)).pages).toHaveLength(2);
    const preview = await ctx.api.get('/api/studio/preview');
    expect(preview.body.viewports.map((v: { id: string }) => v.id)).toEqual(['desktop', 'tablet', 'mobile']);
    expect(preview.body.pages).toEqual([
      { label: 'Inicio', path: '/' },
      { label: 'Contacto', path: '/contacto/' },
    ]);
  });
});
