/**
 * Prueba de wordpress/runtime/content.php (contenido que crean los agentes de IA)
 * en un WordPress real, sobre un proyecto temporal.
 *
 *   pnpm test:content
 */
import fs from 'node:fs';
import path from 'node:path';

import { WordPressRuntime } from '@workspace/wordpress-runtime';

import { createTempProject } from './puente-tests.js';

const root = createTempProject('content-tests', {
  version: 1,
  plugins: ['studio-blocks'],
  pages: [],
  reading: { showOnFront: 'posts', postsPerPage: 10 },
  permalinkStructure: '/%postname%/',
});
const runtime = new WordPressRuntime({
  siteUrl: 'http://localhost:8898/api/wordpress',
  projectRoot: root,
  logger: { info: () => undefined, warn: (m) => console.warn(m), error: (m) => console.error(m) },
});

let failed = 0;
const check = (ok: boolean, name: string, detail?: unknown): void => {
  if (ok) console.log(`  ✔ ${name}`);
  else {
    failed += 1;
    console.log(`  ✖ ${name}${detail === undefined ? '' : `\n      ${JSON.stringify(detail).slice(0, 800)}`}`);
  }
};
const page = async (url: string): Promise<string> =>
  new TextDecoder().decode((await runtime.request({ url: `/api/wordpress${url}`, method: 'GET' })).bytes);
const content = (args: Record<string, unknown>) => runtime.runScript('content', args);
const rejects = async (args: Record<string, unknown>): Promise<boolean> =>
  content(args).then(
    () => false,
    () => true,
  );

try {
  await runtime.start();
  const status = runtime.getStatus();
  if (status.state !== 'ready') throw new Error(`WordPress no arrancó: ${status.error ?? status.state}`);

  // Un patrón como los que puede escribir la IA.
  fs.writeFileSync(
    path.join(runtime.paths.siteThemeDir, 'patterns', 'saludo.php'),
    "<?php\n/**\n * Title: Saludo\n * Slug: studio-theme/saludo\n */\ndefined( 'ABSPATH' ) || exit;\n?>\n" +
      "<!-- wp:paragraph -->\n<p><?php esc_html_e( 'Texto del patrón', 'studio-theme' ); ?></p>\n<!-- /wp:paragraph -->\n",
  );

  const body =
    '<!-- wp:heading -->\n<h2 class="wp-block-heading">Quiénes somos</h2>\n<!-- /wp:heading -->\n\n' +
    '<!-- wp:pattern {"slug":"studio-theme/saludo"} /-->\n\n' +
    '<!-- wp:html -->\n<script>alert("no")</script><p onclick="x()">Fin \\ "comillas"</p>\n<!-- /wp:html -->';
  const created = await content({ action: 'upsert', type: 'page', slug: 'inicio', title: 'Inicio', content: body });
  check(created.created === true && created.slug === 'inicio', 'crea una página', created);
  const updated = await content({ action: 'upsert', type: 'page', slug: 'inicio', title: 'Portada', content: body });
  check(updated.created === false, 'actualiza la misma página sin duplicarla', updated);
  await content({ action: 'upsert', type: 'page', slug: 'contacto', title: 'Contacto', content: '' });
  await content({ action: 'upsert', type: 'post', slug: 'noticia', title: 'Noticia', content: '', status: 'draft' });

  await content({ action: 'front_page', slug: 'inicio' });
  await content({ action: 'menu', items: [{ label: 'Hablemos', pageSlug: 'contacto' }, { label: 'Externo', url: 'https://example.org/' }] });
  await content({ action: 'menu', items: [{ label: 'Escríbenos', pageSlug: 'contacto' }] });
  await content({ action: 'identity', title: 'Clínica <b>Sol</b>', tagline: 'Dentistas' });

  const list = await content({ action: 'list' });
  const items = list.items as { type: string; slug: string; title: string; status: string }[];
  check(items.filter((i) => i.slug === 'inicio').length === 1 && items.some((i) => i.slug === 'noticia' && i.status === 'draft'), 'lista páginas y borradores', items);
  check(list.frontPage === 'inicio' && list.title === 'Clínica Sol', 'portada e identidad saneada', list);

  const home = await page('/');
  check(home.includes('Quiénes somos') && home.includes('Texto del patrón'), 'la portada muestra los bloques y el patrón', [home.includes('Quiénes somos'), home.includes('Texto del patrón')]);
  check(!home.includes('alert("no")</script>') && !home.includes('onclick="x()"'), 'el HTML pasa por wp_kses_post');
  check(home.includes('Escríbenos') && !home.includes('Hablemos'), 'el menú se reemplaza y se ve en la cabecera');

  check(await rejects({ action: 'front_page', slug: 'no-existe' }), 'rechaza una portada inexistente');
  check(await rejects({ action: 'menu', items: [{ label: 'x', url: 'javascript:alert(1)' }] }), 'rechaza enlaces javascript:');
  check(await rejects({ action: 'borrar-todo' }), 'rechaza acciones desconocidas');
} finally {
  await runtime.stop();
  fs.rmSync(root, { recursive: true, force: true });
}
console.log(failed === 0 ? '\n✔ content.php funciona en un WordPress real.' : `\n✖ ${failed} comprobación(es) fallan.`);
process.exit(failed === 0 ? 0 : 1);
