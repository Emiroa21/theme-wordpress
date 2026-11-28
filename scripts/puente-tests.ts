/**
 * Pruebas PHP de Puente Sync dentro de un WordPress real (PHP.wasm + SQLite).
 *
 *   pnpm test:puente
 *
 * Crea un proyecto temporal (copia de wordpress/), instala un sitio limpio con
 * puente-sync activo y ejecuta wordpress/plugins/puente-sync/tests/test-*.php.
 * No toca .local/ del proyecto real.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { ensureSites, findProjectRoot, WordPressRuntime } from '@workspace/wordpress-runtime';

const MARKER = '@@PUENTE_TESTS@@';
const repo = findProjectRoot();

/** Proyecto temporal con la caché de descargas reutilizada (no hace falta red). */
export function createTempProject(name: string, blueprint: Record<string, unknown>): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `${name}-`));
  fs.writeFileSync(path.join(root, 'pnpm-workspace.yaml'), 'packages: []\n');
  fs.cpSync(path.join(repo, 'wordpress'), path.join(root, 'wordpress'), {
    recursive: true,
    filter: (src) => !src.includes(`${path.sep}node_modules`),
  });
  const cache = path.join(repo, '.local', 'cache');
  if (fs.existsSync(cache)) fs.cpSync(cache, path.join(root, '.local', 'cache'), { recursive: true });
  fs.writeFileSync(path.join(root, 'wordpress', 'studio.blueprint.json'), JSON.stringify(blueprint, null, 2));
  ensureSites(root);
  return root;
}

export const PUENTE_BLUEPRINT = {
  version: 1,
  plugins: ['studio-blocks', 'puente-sync'],
  pages: [],
  reading: { showOnFront: 'posts', postsPerPage: 10 },
  permalinkStructure: '/%postname%/',
};

async function main(): Promise<void> {
  const root = createTempProject('puente-tests', PUENTE_BLUEPRINT);
  const runtime = new WordPressRuntime({
    siteUrl: 'http://localhost:8899/api/wordpress',
    projectRoot: root,
    logger: { info: () => undefined, warn: (m) => console.warn(m), error: (m) => console.error(m) },
  });
  let failed = 0;
  try {
    await runtime.start();
    const status = runtime.getStatus();
    if (status.state !== 'ready') throw new Error(`WordPress no arrancó: ${status.error ?? status.state}`);

    const testsDir = path.join(root, 'wordpress', 'plugins', 'puente-sync', 'tests');
    const files = fs.readdirSync(testsDir).filter((f) => /^test-.*\.php$/.test(f)).sort();
    for (const file of files) {
      const output = await runtime.exclusive(`puente ${file}`, async (php) => {
        const response = await php.run({
          scriptPath: `/wordpress/wp-content/plugins/puente-sync/tests/${file}`,
          env: { STUDIO_WP_ROOT: '/wordpress' },
        });
        return { text: response.text, errors: response.errors };
      });
      const index = output.text.lastIndexOf(MARKER);
      if (index === -1) {
        failed += 1;
        console.log(`✖ ${file}: sin resultados\n${(output.errors || output.text).slice(-1500)}`);
        continue;
      }
      const results = JSON.parse(output.text.slice(index + MARKER.length)) as { name: string; ok: boolean; error?: string }[];
      console.log(`\n${file}`);
      for (const result of results) {
        if (result.ok) console.log(`  ✔ ${result.name}`);
        else {
          failed += 1;
          console.log(`  ✖ ${result.name}\n      ${result.error}`);
        }
      }
    }
  } finally {
    await runtime.stop();
    fs.rmSync(root, { recursive: true, force: true });
  }
  console.log(failed === 0 ? '\n✔ Todas las pruebas de Puente Sync pasan.' : `\n✖ ${failed} prueba(s) fallan.`);
  process.exit(failed === 0 ? 0 : 1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1'))) {
  await main();
}
