/**
 * Prueba de extremo a extremo de Puente Sync con TRES sitios WordPress reales
 * (A estudio, B sitio real enlazado, C sitio limpio para la migración por paquetes).
 *
 *   pnpm test:puente:e2e
 *
 * A (estudio, :8801) y B (sitio real, :8802) son dos APIs del estudio sobre
 * proyectos temporales. Se enlazan con una clave, se sincroniza contenido con
 * términos, medios (incluido uno de 9 MiB en 2 fragmentos) y referencias, se
 * provocan y resuelven conflictos, se borra, se usa un lote sin red y se
 * comprueban las defensas de firma.
 */
import { type ChildProcess, spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

import { findProjectRoot } from '@workspace/wordpress-runtime';

import { createTempProject, PUENTE_BLUEPRINT } from './puente-tests.js';

const repo = findProjectRoot();
const require = createRequire(import.meta.url);
const tsxCli = require.resolve('tsx/cli');

let failures = 0;
const check = (ok: unknown, label: string, detail?: unknown): void => {
  if (ok) console.log(`  ✔ ${label}`);
  else {
    failures += 1;
    console.log(`  ✖ ${label}${detail === undefined ? '' : `\n      ${typeof detail === 'string' ? detail : JSON.stringify(detail).slice(0, 600)}`}`);
  }
};
const step = (title: string): void => console.log(`\n${title}`);
const sha = (data: Buffer | Uint8Array): string => createHash('sha256').update(data).digest('hex');

class Site {
  readonly base: string;
  readonly root: string;
  process: ChildProcess | null = null;
  cookies = new Map<string, string>();
  nonce = '';
  log = '';

  constructor(
    readonly name: string,
    readonly port: number,
  ) {
    // 127.0.0.1 explícito: evita que «localhost» resuelva a ::1 mientras la API escucha en IPv4.
    this.base = `http://127.0.0.1:${port}`;
    this.root = createTempProject(`puente-e2e-${name}`, { ...PUENTE_BLUEPRINT, siteTitle: `Sitio ${name}` });
  }

  start(): void {
    this.process = spawn(process.execPath, [tsxCli, path.join(repo, 'artifacts/api-server/src/index.ts')], {
      env: {
        ...process.env,
        NODE_ENV: 'development',
        PORT: String(this.port),
        STUDIO_PROJECT_ROOT: this.root,
        STUDIO_PUBLIC_ORIGIN: this.base,
        LOG_LEVEL: 'warn',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    this.process.stdout?.on('data', (d: Buffer) => (this.log += d.toString()));
    this.process.stderr?.on('data', (d: Buffer) => (this.log += d.toString()));
  }

  async ready(): Promise<void> {
    for (let i = 0; i < 180; i += 1) {
      try {
        const res = await fetch(`${this.base}/api/studio`, { headers: { Origin: this.base } });
        if (res.ok) {
          const body = (await res.json()) as { runtime: { state: string; error?: string } };
          if (body.runtime.state === 'ready') return;
          if (body.runtime.state === 'error') throw new Error(body.runtime.error);
        }
      } catch (error) {
        // Mientras el servidor no escucha, fetch falla con TypeError: se reintenta.
        if (!(error instanceof TypeError)) throw error;
      }
      await new Promise((r) => setTimeout(r, 1000));
    }
    throw new Error(`${this.name} no arrancó:\n${this.log.slice(-2000)}`);
  }

  private cookieHeader(): string {
    return [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
  }

  private store(res: Response): void {
    for (const line of res.headers.getSetCookie()) {
      const [pair] = line.split(';');
      const index = pair!.indexOf('=');
      this.cookies.set(pair!.slice(0, index), pair!.slice(index + 1));
    }
  }

  async login(): Promise<void> {
    const res = await fetch(`${this.base}/api/studio/login`, { headers: { Origin: this.base }, redirect: 'manual' });
    this.store(res);
    const nonce = await fetch(`${this.base}/api/wordpress/wp-admin/admin-ajax.php?action=rest-nonce`, {
      headers: { Cookie: this.cookieHeader() },
    });
    this.nonce = (await nonce.text()).trim();
  }

  /** Llamada a la REST de WordPress autenticada como administrador. */
  async rest<T = any>(method: string, route: string, body?: unknown, raw?: { data: Buffer; type: string; filename: string }): Promise<{ status: number; body: T }> {
    const headers: Record<string, string> = { Cookie: this.cookieHeader(), 'X-WP-Nonce': this.nonce };
    let payload: string | Uint8Array | undefined;
    if (raw) {
      headers['Content-Type'] = raw.type;
      headers['Content-Disposition'] = `attachment; filename="${raw.filename}"`;
      payload = new Uint8Array(raw.data);
    } else if (body !== undefined) {
      headers['Content-Type'] = typeof body === 'string' ? 'application/json' : 'application/json';
      payload = typeof body === 'string' ? body : JSON.stringify(body);
    }
    const res = await fetch(`${this.base}/api/wordpress/wp-json${route}`, { method, headers, body: payload });
    const text = await res.text();
    let parsed: unknown = text;
    try {
      parsed = JSON.parse(text);
    } catch {
      // respuesta no JSON
    }
    return { status: res.status, body: parsed as T };
  }

  /** Bytes de una ruta REST (descargas) con la sesión del administrador. */
  async download(route: string): Promise<{ status: number; data: Buffer }> {
    const res = await fetch(`${this.base}/api/wordpress/wp-json${route}`, {
      headers: { Cookie: this.cookieHeader(), 'X-WP-Nonce': this.nonce },
    });
    return { status: res.status, data: Buffer.from(await res.arrayBuffer()) };
  }

  /** Ejecuta un trabajo de migración por pasos hasta terminar. */
  async runJob(kind: 'export' | 'import', job: any): Promise<any> {
    let current = job;
    for (let guard = 0; current && !current.finished && guard < 500; guard += 1) {
      current = (await this.rest('POST', `/puente/v1/admin/migration/${kind}/${current.id}/step`)).body;
    }
    return current;
  }

  /** HTML de una pantalla de wp-admin con la sesión del administrador. */
  async admin(pathAndQuery: string): Promise<{ status: number; html: string }> {
    const res = await fetch(`${this.base}/api/wordpress/wp-admin/${pathAndQuery}`, { headers: { Cookie: this.cookieHeader() } });
    return { status: res.status, html: await res.text() };
  }

  async post(id: number): Promise<any> {
    return (await this.rest('GET', `/wp/v2/posts/${id}?context=edit`)).body;
  }

  async findBySlug(type: 'posts' | 'pages', slug: string): Promise<any | undefined> {
    const res = await this.rest<any[]>('GET', `/wp/v2/${type}?slug=${slug}&status=any&context=edit`);
    return Array.isArray(res.body) ? res.body[0] : undefined;
  }

  async stop(): Promise<void> {
    this.process?.kill();
    await new Promise((r) => setTimeout(r, 500));
    fs.rmSync(this.root, { recursive: true, force: true });
  }
}

// PNG 1×1 válido.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

async function main(): Promise<void> {
  const a = new Site('A', 8801);
  const b = new Site('B', 8802);
  const c = new Site('C', 8803);
  try {
    step('Arranque de dos sitios');
    a.start();
    b.start();
    c.start();
    await Promise.all([a.ready(), b.ready(), c.ready()]);
    await Promise.all([a.login(), b.login(), c.login()]);
    check(a.nonce.length > 0 && b.nonce.length > 0, 'ambos sitios listos y con sesión de administrador');

    step('Enlace');
    const key = await b.rest('POST', '/puente/v1/admin/pairing-key');
    check(key.status === 200 && String(key.body.key).startsWith('puente1.'), 'B genera una clave de enlace', key.body);
    const pair = await a.rest('POST', '/puente/v1/admin/pair', { key: key.body.key });
    check(pair.status === 200 && pair.body.id, 'A se enlaza con B usando la clave', pair.body);
    const peerB = String(pair.body.id);
    const reuse = await a.rest('POST', '/puente/v1/admin/pair', { key: key.body.key });
    check(reuse.status >= 400, 'la clave no sirve dos veces', reuse.body);
    const statusB = await b.rest('GET', '/puente/v1/admin/status');
    check(statusB.body.peers?.length === 1 && statusB.body.peers[0].initiator === false, 'B registra a A como par que inicia');

    step('Envío automático al publicar (A → B)');
    const cat = await a.rest('POST', '/wp/v2/categories', { name: 'Noticias' });
    const img = await a.rest('POST', '/wp/v2/media', undefined, { data: PNG, type: 'image/png', filename: 'logo.png' });
    // Texto aleatorio (base64): no se comprime en el ZIP de migración, así el paquete ocupa más de un fragmento.
    const big = Buffer.from(randomBytes(9 * 1024 * 1024).toString('base64').slice(0, 12 * 1024 * 1024));
    const doc = await a.rest('POST', '/wp/v2/media', undefined, { data: big, type: 'text/plain', filename: 'grande.txt' });
    check(cat.status === 201 && img.status === 201 && doc.status === 201, 'A crea categoría, imagen y un archivo de 12 MiB', doc.status === 201 ? undefined : doc.body);
    const content = `<!-- wp:image {"id":${img.body.id},"sizeSlug":"full"} --><figure class="wp-block-image size-full"><img src="${img.body.source_url}" alt="" class="wp-image-${img.body.id}"/></figure><!-- /wp:image --><!-- wp:paragraph --><p><a href="${a.base}/api/wordpress/contacto/">Contacto</a></p><!-- /wp:paragraph -->`;
    const post = await a.rest('POST', '/wp/v2/posts', {
      title: 'Hola desde el estudio',
      slug: 'hola-estudio',
      status: 'publish',
      content,
      categories: [cat.body.id],
      featured_media: img.body.id,
    });
    const page = await a.rest('POST', '/wp/v2/pages', { title: 'Servicios', slug: 'servicios', status: 'publish', content: '<!-- wp:paragraph --><p>Página</p><!-- /wp:paragraph -->' });
    check(post.status === 201 && page.status === 201, 'A publica una entrada y una página');

    const bPost = await b.findBySlug('posts', 'hola-estudio');
    const statusA = await a.rest('GET', '/puente/v1/admin/status');
    check(bPost?.title?.raw === 'Hola desde el estudio', 'la entrada llegó a B sin pulsar nada', {
      enB: bPost?.title,
      registroA: statusA.body.log?.slice(0, 6),
      paresA: statusA.body.peers,
    });
    if (!bPost) throw new Error('Sin la entrada en B no se puede seguir.');
    const bCats = await b.rest<any[]>('GET', `/wp/v2/categories?include=${(bPost?.categories ?? []).join(',')}`);
    check(bCats.body?.[0]?.name === 'Noticias', 'con su categoría (por UUID)');
    const bMedia = await b.rest('GET', `/wp/v2/media/${bPost?.featured_media}`);
    check(bPost?.featured_media > 0 && bMedia.status === 200, 'con su imagen destacada');
    const bImageBytes = Buffer.from(await (await fetch(String(bMedia.body.source_url))).arrayBuffer());
    check(sha(bImageBytes) === sha(PNG), 'el archivo de la imagen es idéntico (SHA-256)');
    const bContent = String(bPost?.content?.raw ?? '');
    check(bContent.includes(`${b.base}/api/wordpress/contacto/`) && !bContent.includes(a.base), 'las URLs se convirtieron al dominio de B', bContent.slice(0, 400));
    check(bContent.includes(`"id":${bPost?.featured_media}`) && bContent.includes(`wp-image-${bPost?.featured_media}`), 'el bloque imagen apunta al ID local de B');
    const bDocs = await b.rest<any[]>('GET', '/wp/v2/media?search=grande&per_page=5');
    const bDoc = bDocs.body?.[0];
    const bDocBytes = bDoc ? Buffer.from(await (await fetch(String(bDoc.source_url))).arrayBuffer()) : Buffer.alloc(0);
    check(bDocBytes.length === big.length && sha(bDocBytes) === sha(big), 'el archivo de 12 MiB llegó entero en fragmentos de 8 MiB');
    check((await b.findBySlug('pages', 'servicios'))?.title?.raw === 'Servicios', 'la página también');

    await a.rest('POST', '/puente/v1/admin/settings', { auto_push: false });

    step('Recoger cambios de B (B → A)');
    await b.rest('POST', `/wp/v2/posts/${bPost.id}`, { title: 'Editado en el sitio real' });
    const sync1 = await a.rest('POST', '/puente/v1/admin/sync', { peer: peerB });
    check(sync1.body.pull?.applied >= 1, 'A recoge el cambio de B', sync1.body);
    check((await a.post(post.body.id)).title.raw === 'Editado en el sitio real', 'el título de A se actualizó');

    step('Conflicto → «Conservar local»');
    await a.rest('POST', `/wp/v2/posts/${post.body.id}`, { content: '<!-- wp:paragraph --><p>Versión A</p><!-- /wp:paragraph -->' });
    await b.rest('POST', `/wp/v2/posts/${bPost.id}`, { content: '<!-- wp:paragraph --><p>Versión B</p><!-- /wp:paragraph -->' });
    const sync2 = await a.rest('POST', '/puente/v1/admin/sync', { peer: peerB });
    const conflicts1 = await a.rest<any[]>('GET', '/puente/v1/admin/conflicts');
    check(sync2.body.pull?.conflicts === 1 && conflicts1.body.length === 1, 'se detecta el conflicto y no se sobrescribe nada', sync2.body);
    check((await a.post(post.body.id)).content.raw.includes('Versión A') && (await b.post(bPost.id)).content.raw.includes('Versión B'), 'cada sitio conserva su versión');
    check(conflicts1.body[0]?.local?.content?.includes('Versión A') && conflicts1.body[0]?.remote?.content?.includes('Versión B'), 'el conflicto guarda las dos versiones (lado a lado)');
    step('Pantalla de administración (Herramientas → Puente Sync)');
    for (const tab of ['status', 'link', 'sync', 'conflicts', 'settings', 'guide']) {
      const screen = await a.admin(`tools.php?page=puente-sync&tab=${tab}`);
      const broken = /critical error|Fatal error|Warning:|Notice:|Deprecated:/i.test(screen.html);
      check(screen.status === 200 && screen.html.includes('nav-tab-active') && !broken, `pestaña «${tab}» sin errores`, broken ? screen.html.match(/(Fatal error|Warning|Notice|Deprecated)[^<]{0,300}/i)?.[0] : screen.status);
      if (tab === 'conflicts') {
        // wp_text_diff() marca las palabras distintas con <ins>/<del>: se compara el texto sin etiquetas.
        const text = screen.html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
        check(
          /Versión A/.test(text) && /Versión B/.test(text) && screen.html.includes('value="Conservar local"') && screen.html.includes('value="Usar remoto"'),
          'la pestaña Conflictos muestra la diferencia lado a lado y las dos acciones',
          text.slice(text.indexOf('Conflictos'), text.indexOf('Conflictos') + 600),
        );
      }
    }

    await a.rest('POST', `/puente/v1/admin/conflicts/${conflicts1.body[0].id}/resolve`, { resolution: 'local' });
    const sync3 = await a.rest('POST', '/puente/v1/admin/sync', { peer: peerB });
    check((await b.post(bPost.id)).content.raw.includes('Versión A'), 'tras «Conservar local», B recibe la versión de A', sync3.body);
    check(((await a.rest<any[]>('GET', '/puente/v1/admin/conflicts')).body ?? []).length === 0, 'sin conflictos abiertos');

    step('Conflicto → «Usar remoto»');
    await a.rest('POST', `/wp/v2/posts/${post.body.id}`, { title: 'Título A' });
    await b.rest('POST', `/wp/v2/posts/${bPost.id}`, { title: 'Título B' });
    await a.rest('POST', '/puente/v1/admin/sync', { peer: peerB });
    const conflicts2 = await a.rest<any[]>('GET', '/puente/v1/admin/conflicts');
    check(conflicts2.body.length === 1, 'nuevo conflicto detectado');
    await a.rest('POST', `/puente/v1/admin/conflicts/${conflicts2.body[0].id}/resolve`, { resolution: 'remote' });
    check((await a.post(post.body.id)).title.raw === 'Título B', 'tras «Usar remoto», A tiene la versión de B');
    const sync4 = await a.rest('POST', '/puente/v1/admin/sync', { peer: peerB });
    check(sync4.body.pull?.conflicts === 0 && sync4.body.push?.conflicts === 0, 'la siguiente sincronización queda limpia', sync4.body);
    check((await b.post(bPost.id)).title.raw === 'Título B', 'B mantiene su título');

    step('Borrado');
    await a.rest('DELETE', `/wp/v2/pages/${page.body.id}?force=true`);
    await a.rest('POST', '/puente/v1/admin/sync', { peer: peerB });
    check((await b.findBySlug('pages', 'servicios')) === undefined, 'la página borrada en A desaparece de B');

    step('Lote sin red (firmado)');
    await a.rest('POST', '/wp/v2/posts', { title: 'Llega por lote', slug: 'por-lote', status: 'publish' });
    const batch = await a.rest('GET', `/puente/v1/admin/batch/export?peer=${peerB}`);
    check(batch.status === 200 && batch.body.signature, 'A exporta un lote firmado');
    const tampered = JSON.parse(JSON.stringify(batch.body));
    const item = tampered.body.items.find((i: any) => i.payload?.title === 'Llega por lote');
    item.payload.title = 'Alterado';
    const badImport = await b.rest('POST', '/puente/v1/admin/batch/import', JSON.stringify(tampered));
    check(badImport.status === 403, 'un lote alterado se rechaza por firma', badImport.body);
    const goodImport = await b.rest('POST', '/puente/v1/admin/batch/import', JSON.stringify(batch.body));
    check(goodImport.status === 200 && (await b.findBySlug('posts', 'por-lote'))?.title?.raw === 'Llega por lote', 'el lote auténtico se importa', goodImport.body);

    step('Defensas');
    const unsigned = await fetch(`${b.base}/api/wordpress/wp-json/puente/v1/changes?since=0`);
    check(unsigned.status === 401, 'B rechaza peticiones sin firma');
    const forged = await fetch(`${b.base}/api/wordpress/wp-json/puente/v1/changes?since=0`, {
      headers: {
        'X-Puente-Site': peerB,
        'X-Puente-Timestamp': String(Math.floor(Date.now() / 1000)),
        'X-Puente-Nonce': '0'.repeat(32),
        'X-Puente-Signature': 'f'.repeat(64),
      },
    });
    check(forged.status === 401, 'y firmas falsificadas');

    step('Paquete del estudio');
    const zip = await fetch(`${a.base}/api/studio/export`, {
      method: 'POST',
      headers: { Origin: a.base, 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'puente' }),
    });
    const zipRecord = (await zip.json()) as { id?: string; fileName?: string };
    const zipFile = path.join(a.root, '.local', 'sites', 'principal', 'studio', 'exports', `${zipRecord.id}.zip`);
    const zipBytes = fs.existsSync(zipFile) ? fs.readFileSync(zipFile) : Buffer.alloc(0);
    check(zip.status === 201 && zipBytes.includes(Buffer.from('puente-sync/puente-sync.php')) && !zipBytes.includes(Buffer.from('puente-sync/tests/')), 'el estudio exporta el ZIP de Puente Sync sin las pruebas', zipRecord);
    step('Migración por paquetes');
    const exported = await a.runJob('export', (await a.rest('POST', '/puente/v1/admin/migration/export', { database: true, media: true })).body);
    check(exported?.finished && exported.counts?.posts >= 2 && exported.counts?.attachments >= 2, 'A genera el paquete por pasos (base de datos + medios)', exported);
    const pkg = await a.download(`/puente/v1/admin/migration/download/${exported.id}`);
    check(pkg.status === 200 && pkg.data.subarray(0, 2).toString() === 'PK' && sha(pkg.data) === exported.sha256, 'el paquete se descarga como ZIP íntegro (SHA-256)');
    check(pkg.data.includes(Buffer.from('manifest.json')) && pkg.data.includes(Buffer.from('content-0001.json')) && pkg.data.includes(Buffer.from('.part-0002')), 'con manifest, lotes de contenido y medios en partes de 8 MiB');

    const themeJob = await a.runJob('export', (await a.rest('POST', '/puente/v1/admin/migration/export', { theme: true })).body);
    const themePkg = await a.download(`/puente/v1/admin/migration/download/${themeJob.id}`);
    check(themePkg.data.includes(Buffer.from('theme/studio-theme/theme.json')) && !themePkg.data.includes(Buffer.from('content-0001.json')), 'el paquete «solo tema» lleva los archivos del tema y nada de la base');

    const CH = 8 * 1024 * 1024;
    const packageSha = sha(pkg.data);
    const sendChunk = (site: Site, offset: number) =>
      site.rest('POST', '/puente/v1/admin/migration/upload', {
        sha256: packageSha,
        size: pkg.data.length,
        offset,
        data: pkg.data.subarray(offset, offset + CH).toString('base64'),
      });
    const first = await sendChunk(c, 0);
    check(first.body.received === Math.min(CH, pkg.data.length) && !first.body.complete, 'C recibe el primer fragmento y la subida se «corta»', first.body);
    const resumed = await sendChunk(c, 0);
    check(resumed.body.received === first.body.received, 'al reintentar desde 0, C indica dónde reanudar', resumed.body);
    let upload = resumed.body;
    for (let guard = 0; !upload.complete && guard < 50; guard += 1) upload = (await sendChunk(c, upload.received)).body;
    check(upload.complete === true, 'la subida reanudada se completa y verifica');

    const noConfirm = await c.rest('POST', '/puente/v1/admin/migration/import', { sha256: packageSha, mode: 'replace', confirm: 'si' });
    check(noConfirm.status === 400, '«Reemplazar» exige escribir CONFIRMAR', noConfirm.body);
    const imported = await c.runJob('import', (await c.rest('POST', '/puente/v1/admin/migration/import', { sha256: packageSha, mode: 'merge' })).body);
    const report = imported?.report ?? {};
    check(imported?.finished && report.destination?.posts === report.source?.posts && report.destination?.attachments === report.source?.attachments && report.destination?.terms === report.source?.terms, 'C importa con «Fusionar» y el informe cuadra origen/destino', report);
    const cPost = await c.findBySlug('posts', 'hola-estudio');
    const cMedia = cPost ? await c.rest('GET', `/wp/v2/media/${cPost.featured_media}`) : { body: {} as any };
    const cBytes = cMedia.body?.source_url ? Buffer.from(await (await fetch(String(cMedia.body.source_url))).arrayBuffer()) : Buffer.alloc(0);
    check(cPost && sha(cBytes) === sha(PNG), 'la entrada llega a C con su imagen destacada idéntica');
    const cPage = await c.rest<any[]>('GET', '/wp/v2/posts?search=Llega&context=edit');
    check(String(cPost?.content?.raw ?? '').includes('Versión A') && !JSON.stringify(cPage.body).includes(a.base) && !String(cPost?.content?.raw).includes(a.base), 'el contenido llega con las URLs de C (ninguna de A)');
    const cOptions = await c.rest('GET', '/wp/v2/settings');
    check(cOptions.body?.title === 'Sitio A', 'las opciones básicas viajan (título del sitio)', cOptions.body?.title);

    await b.rest('POST', '/wp/v2/posts', { title: 'Solo en B', slug: 'solo-en-b', status: 'publish' });
    let upB: any = { received: 0, complete: false };
    for (let guard = 0; !upB.complete && guard < 50; guard += 1) upB = (await sendChunk(b, upB.received)).body;
    const replaced = await b.runJob('import', (await b.rest('POST', '/puente/v1/admin/migration/import', { sha256: packageSha, mode: 'replace', confirm: 'CONFIRMAR' })).body);
    check(replaced?.finished && replaced.backup, '«Reemplazar» crea antes un respaldo', replaced);
    check((await b.findBySlug('posts', 'solo-en-b')) === undefined && (await b.findBySlug('posts', 'hola-estudio')) !== undefined, 'y deja en B exactamente el contenido del paquete');

  } catch (error) {
    failures += 1;
    console.log(`\n✖ Error: ${(error as Error).stack ?? error}`);
    console.log(`\n--- registro A ---\n${a.log.slice(-1500)}\n--- registro B ---\n${b.log.slice(-1500)}`);
  } finally {
    await Promise.all([a.stop(), b.stop(), c.stop()]);
  }
  console.log(failures === 0 ? '\n✔ Extremo a extremo con tres sitios (A, B y C): todo correcto.' : `\n✖ ${failures} comprobación(es) fallan.`);
  process.exit(failures === 0 ? 0 : 1);
}

await main();
