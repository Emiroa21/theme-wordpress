import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { GetStudioResponse } from '@workspace/api-zod';

import { createTestContext, HOST, ORIGIN, type TestContext } from './helpers.js';

let ctx: TestContext;
afterEach(() => ctx?.cleanup());

describe('barreras de seguridad', () => {
  it('rechaza un Host desconocido (DNS rebinding), también en el proxy', async () => {
    ctx = createTestContext();
    const res = await request(ctx.app).get('/api/wordpress/').set('Host', 'evil.example:8787');
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('FORBIDDEN_ORIGIN');
  });

  it('rechaza orígenes ajenos y peticiones de escritura sin Origin', async () => {
    ctx = createTestContext();
    const evil = await request(ctx.app).get('/api/studio').set('Host', HOST).set('Origin', 'https://evil.example');
    expect(evil.status).toBe(403);
    const crossSite = await request(ctx.app).get('/api/studio').set('Host', HOST).set('Sec-Fetch-Site', 'cross-site');
    expect(crossSite.status).toBe(403);
    const noOrigin = await request(ctx.app).post('/api/studio/sync').set('Host', HOST);
    expect(noOrigin.status).toBe(403);
    const referer = await request(ctx.app).get('/api/studio').set('Host', HOST).set('Referer', `${ORIGIN}/exports`);
    expect(referer.status).toBe(200);
  });

  it('las rutas del estudio no existen fuera de desarrollo', async () => {
    ctx = createTestContext({ nodeEnv: 'production' });
    const res = await ctx.api.get('/api/studio');
    expect(res.status).toBe(404);
    expect(res.body.code).toBe('NOT_DEVELOPMENT');
  });

  it('GET /api/studio cumple el contrato', async () => {
    ctx = createTestContext();
    const res = await ctx.api.get('/api/studio');
    expect(res.status).toBe(200);
    expect(GetStudioResponse.safeParse(res.body).success).toBe(true);
    expect(res.body.theme.templates).toContain('index');
    expect(res.body.storage.limits.perFileBytes).toBe(512 * 1024 * 1024);
  });

  it('healthz responde y las rutas desconocidas devuelven ApiError', async () => {
    ctx = createTestContext();
    expect((await ctx.api.get('/api/healthz')).body).toEqual({ status: 'ok' });
    const missing = await ctx.api.get('/api/nada');
    expect(missing.status).toBe(404);
    expect(missing.body.code).toBe('NOT_FOUND');
  });
});

describe('proxy /api/wordpress', () => {
  it('responde 503 con Retry-After mientras el runtime arranca', async () => {
    ctx = createTestContext();
    ctx.runtime.status = { state: 'starting' };
    const res = await ctx.api.get('/api/wordpress/wp-admin/');
    expect(res.status).toBe(503);
    expect(res.headers['retry-after']).toBe('3');
    expect(res.body.code).toBe('RUNTIME_STARTING');
  });

  it('reenvía método, ruta, cookies y cuerpo crudo, y devuelve varias Set-Cookie', async () => {
    ctx = createTestContext();
    ctx.runtime.respond = () => ({
      httpStatusCode: 302,
      headers: { location: [`${ORIGIN}/api/wordpress/wp-admin/`], 'set-cookie': ['a=1; path=/', 'b=2; path=/'] },
      bytes: new Uint8Array(),
    });
    const res = await ctx.api
      .post('/api/wordpress/wp-login.php?x=1')
      .set('Cookie', 'wordpress_test_cookie=1')
      .set('Content-Type', 'application/x-www-form-urlencoded')
      .send('log=admin&pwd=x');
    expect(res.status).toBe(302);
    expect(res.headers['set-cookie']).toHaveLength(2);
    const forwarded = ctx.runtime.requests[0]!;
    expect(forwarded.url).toBe('/api/wordpress/wp-login.php?x=1');
    expect(forwarded.method).toBe('POST');
    expect(forwarded.headers?.cookie).toBe('wordpress_test_cookie=1');
    expect(new TextDecoder().decode(forwarded.body as Uint8Array)).toBe('log=admin&pwd=x');
  });
});

describe('acceso rápido', () => {
  it('crea las cookies de WordPress y redirige al Editor del sitio', async () => {
    ctx = createTestContext();
    ctx.runtime.scripts.set('login', () => ({
      cookies: [
        { name: 'wordpress_abc', value: 'admin|1|tok|h', path: '/api/wordpress/wp-admin' },
        { name: 'wordpress_logged_in_abc', value: 'admin|1|tok|h2', path: '/api/wordpress/' },
      ],
      expires: Math.floor(Date.now() / 1000) + 3600,
      secure: false,
    }));
    const res = await ctx.api.get('/api/studio/login?redirect=site-editor');
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe(`${ORIGIN}/api/wordpress/wp-admin/site-editor.php`);
    const cookies = res.headers['set-cookie'] as unknown as string[];
    expect(cookies.some((c) => c.startsWith('wordpress_abc=') && /HttpOnly/i.test(c) && c.includes('Path=/api/wordpress/wp-admin'))).toBe(true);
  });

  it('503 si WordPress aún no está listo', async () => {
    ctx = createTestContext();
    ctx.runtime.status = { state: 'starting' };
    ctx.runtime.runScript = async () => {
      const { RuntimeNotReadyError } = await import('@workspace/wordpress-runtime');
      throw new RuntimeNotReadyError('starting');
    };
    const res = await ctx.api.get('/api/studio/login');
    expect(res.status).toBe(503);
  });
});
