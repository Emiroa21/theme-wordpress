import fs from 'node:fs';
import path from 'node:path';
import { ensureSites, resolveStudioPaths, slugifySiteName } from '@workspace/wordpress-runtime';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createTestContext, read, sharedLinter, type TestContext } from './helpers.js';

let ctx: TestContext;
beforeEach(() => {
  ctx = createTestContext();
});
afterEach(() => ctx.cleanup());
afterAll(() => sharedLinter.dispose());

const create = (body: Record<string, unknown>) => ctx.api.post('/api/studio/sites').send(body);

describe('sitios', () => {
  it('un proyecto nuevo nace con el sitio principal activo', async () => {
    const res = await ctx.api.get('/api/studio/sites');
    expect(res.status).toBe(200);
    expect(res.body.sites).toHaveLength(1);
    expect(res.body.sites[0]).toMatchObject({ slug: 'principal', themeSlug: 'studio-theme', active: true });
    expect((await ctx.api.get('/api/studio')).body.activeSite.slug).toBe('principal');
  });

  it('crea un sitio con su tema renombrado, marca y blueprint propios', async () => {
    const res = await create({ name: 'Clínica Núñez', description: 'Dentistas', accentColor: '#112233' });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ slug: 'clinica-nunez', themeSlug: 'clinica-nunez', active: false, accentColor: '#112233' });

    const paths = resolveStudioPaths(ctx.root, 'clinica-nunez');
    const style = read(path.join(paths.siteThemeDir, 'style.css'));
    expect(style).toContain('Theme Name: Clínica Núñez');
    expect(style).toContain('Text Domain: clinica-nunez');
    expect(read(path.join(paths.siteThemeDir, 'templates', 'index.html'))).toContain('"slug":"clinica-nunez/hidden-no-results"');
    expect(read(path.join(paths.siteThemeDir, 'theme.json'))).toContain('#112233');
    expect(JSON.parse(read(paths.blueprintFile)).siteTitle).toBe('Clínica Núñez');
    // La plantilla y el sitio principal no cambian.
    expect(read(path.join(ctx.paths.siteThemeDir, 'style.css'))).toContain('Text Domain: studio-theme');
  });

  it('numera los identificadores repetidos y rechaza los inválidos', async () => {
    expect((await create({ name: 'Tienda' })).body.slug).toBe('tienda');
    expect((await create({ name: 'Tienda' })).body.slug).toBe('tienda-2');
    expect((await create({ name: 'Otra', slug: 'tienda' })).body.code).toBe('SITE_EXISTS');
    for (const slug of ['../fuera', 'A', 'con espacio', 'twentytwentyfive']) {
      expect((await create({ name: 'X', slug })).status).toBe(400);
    }
    expect(slugifySiteName('2026: ¡Año nuevo!')).toBe('sitio-2026-ano-nuevo');
  });

  it('al activar detiene el anterior, arranca el nuevo y las rutas pasan a ese sitio', async () => {
    await create({ name: 'Segundo' });
    const first = ctx.runtime;
    const res = await ctx.api.post('/api/studio/sites/segundo/activate');
    expect(res.status).toBe(202);
    await ctx.sites.whenSwitched();
    expect(first.stopped).toBe(1);
    expect(ctx.runtime).not.toBe(first);
    expect(ctx.runtime.started).toBe(1);

    const state = (await ctx.api.get('/api/studio')).body;
    expect(state.activeSite.slug).toBe('segundo');
    expect(state.theme.slug).toBe('segundo');
    expect(state.exports).toEqual([]);
    const file = await ctx.api.get('/api/studio/file?root=theme&path=style.css');
    expect(file.body.content).toContain('Text Domain: segundo');
    expect(JSON.parse(read(ctx.paths.activeSiteFile)).slug).toBe('segundo');
  });

  it('no guarda un archivo abierto en otro sitio', async () => {
    await create({ name: 'Segundo' });
    const opened = (await ctx.api.get('/api/studio/file?root=theme&path=style.css')).body;
    await ctx.api.post('/api/studio/sites/segundo/activate');
    const res = await ctx.api.put('/api/studio/file').send({
      root: 'theme',
      path: 'style.css',
      content: opened.content,
      expectedSha256: opened.sha256,
      site: 'principal',
    });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('SITE_CHANGED');
  });

  it('cambia nombre y descripción', async () => {
    await create({ name: 'Segundo' });
    const res = await ctx.api.patch('/api/studio/sites/segundo').send({ name: 'Renombrado', description: 'Nueva' });
    expect(res.body).toMatchObject({ slug: 'segundo', name: 'Renombrado', description: 'Nueva' });
  });

  it('no borra el sitio activo ni sin confirmación; borra datos y, si se pide, fuentes', async () => {
    expect((await ctx.api.delete('/api/studio/sites/principal').send({ confirm: true })).body.code).toBe('SITE_ACTIVE');
    await create({ name: 'Segundo' });
    expect((await ctx.api.delete('/api/studio/sites/segundo').send({})).status).toBe(400);

    const paths = resolveStudioPaths(ctx.root, 'segundo');
    fs.mkdirSync(paths.htdocsDir, { recursive: true });
    expect((await ctx.api.delete('/api/studio/sites/segundo').send({ confirm: true })).status).toBe(204);
    expect(fs.existsSync(paths.siteDir)).toBe(false);
    expect(fs.existsSync(paths.siteSourceDir)).toBe(true);

    expect((await ctx.api.delete('/api/studio/sites/segundo').send({ confirm: true, deleteSources: true })).status).toBe(204);
    expect(fs.existsSync(paths.siteSourceDir)).toBe(false);
    expect((await ctx.api.get('/api/studio/sites/segundo')).status).toBe(404);
  });

  it('las rutas de sitios exigen el mismo origen', async () => {
    const res = await ctx.api.get('/api/studio/sites').set('Origin', 'http://malicioso.example');
    expect(res.status).toBe(403);
  });
});

describe('migración desde un solo sitio', () => {
  it('traslada los datos locales anteriores a .local/sites/principal', () => {
    const paths = resolveStudioPaths(ctx.root, 'principal');
    fs.rmSync(paths.sitesDir, { recursive: true, force: true });
    fs.rmSync(paths.localDir, { recursive: true, force: true });
    const legacy = path.join(paths.localDir, 'wordpress-site', 'htdocs');
    fs.mkdirSync(legacy, { recursive: true });
    fs.writeFileSync(path.join(legacy, 'wp-config.php'), '<?php');
    fs.mkdirSync(paths.globalStudioDir, { recursive: true });
    fs.writeFileSync(path.join(paths.globalStudioDir, 'state.json'), '{}');

    expect(ensureSites(ctx.root)).toEqual(['principal']);
    expect(fs.existsSync(path.join(paths.htdocsDir, 'wp-config.php'))).toBe(true);
    expect(fs.existsSync(path.join(paths.studioDir, 'state.json'))).toBe(true);
    expect(fs.existsSync(legacy)).toBe(false);
    expect(ensureSites(ctx.root)).toEqual(['principal']);
  });
});
