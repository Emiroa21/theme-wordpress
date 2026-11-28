/**
 * Prueba de humo del runtime: arranca WordPress real, hace peticiones por la cola
 * y se detiene. Uso: pnpm --filter @workspace/wordpress-runtime smoke
 * No usar mientras la API esté en marcha (el bloqueo de sitio lo impedirá).
 */
import { findProjectRoot } from '../paths.js';
import { RuntimeNotReadyError, WordPressRuntime } from '../runtime.js';
import { ensureSites } from '../sites.js';

const siteUrl = process.env.STUDIO_SITE_URL ?? 'http://localhost:8080/api/wordpress';
const site = process.argv.find((arg) => arg.startsWith('--site='))?.slice('--site='.length);
ensureSites(findProjectRoot());
const runtime = new WordPressRuntime({ siteUrl, ...(site ? { site } : {}) });

const fail = (message: string): never => {
  console.error(`✖ ${message}`);
  process.exit(1);
};

// Antes de estar listo, las peticiones se rechazan (la API responde 503 + Retry-After).
const startedAt = Date.now();
const starting = runtime.start();
try {
  await runtime.request({ url: '/api/wordpress/' });
  fail('Se aceptó una petición antes de estar listo.');
} catch (error) {
  if (!(error instanceof RuntimeNotReadyError)) throw error;
  console.log(`✔ Durante el arranque: ${error.message} (Retry-After ${error.retryAfterSeconds}s)`);
}
await starting;

const status = runtime.getStatus();
if (status.state !== 'ready') fail(`Estado ${status.state}: ${status.error ?? ''}`);
console.log(
  `✔ Listo en ${Date.now() - startedAt} ms — WordPress ${status.wordpressVersion}, PHP ${status.phpVersion}`,
);

const info = await runtime.runScript('info');
console.log(`✔ Tema activo: ${String(info.theme)} (bloques: ${String(info.blockTheme)}); plugins: ${JSON.stringify(info.plugins)}`);
if (info.theme !== runtime.paths.themeSlug) fail(`${runtime.paths.themeSlug} no está activo.`);

// Peticiones concurrentes: la cola las serializa.
const [home, admin, login] = await Promise.all([
  runtime.request({ url: '/api/wordpress/' }),
  runtime.request({ url: '/api/wordpress/wp-admin/' }),
  runtime.request({ url: '/api/wordpress/wp-login.php' }),
]);
console.log(`✔ GET / → ${home.httpStatusCode} (${home.bytes.byteLength} bytes)`);
console.log(`✔ GET /wp-admin/ → ${admin.httpStatusCode} ${admin.headers.location?.[0] ?? ''}`);
console.log(`✔ GET /wp-login.php → ${login.httpStatusCode}`);
if (home.httpStatusCode !== 200) fail('La portada no respondió 200.');
if (admin.httpStatusCode !== 302) fail('wp-admin debería redirigir al acceso.');

// La contraseña de instalación ya no sirve (login real, con la cookie de prueba de WordPress).
const attempt = await runtime.request({
  url: '/api/wordpress/wp-login.php',
  method: 'POST',
  headers: {
    'content-type': 'application/x-www-form-urlencoded',
    cookie: 'wordpress_test_cookie=WP%20Cookie%20check',
  },
  body: new TextEncoder().encode('log=admin&pwd=password&wp-submit=Acceder'),
});
const loggedIn = (attempt.headers['set-cookie'] ?? []).some((c) => c.startsWith('wordpress_logged_in'));
const body = new TextDecoder().decode(attempt.bytes);
if (loggedIn) fail('La contraseña de instalación «password» sigue funcionando.');
if (!/login_error/.test(body)) fail('El intento de acceso no mostró un error de credenciales.');
console.log('✔ Acceso con la contraseña de instalación rechazado por credenciales.');

// Comprobaciones internas (código fijo de esta prueba, nunca enviado por un cliente).
const probe = await runtime.exclusive('smoke probe', async (php) => {
  const result = await php.run({
    code: `<?php require '/wordpress/wp-load.php';
      $u = get_userdata(1);
      $r = wp_remote_get(home_url('/'));
      echo json_encode([
        'defaultPassword' => wp_check_password('password', $u->user_pass, 1),
        'hashLength' => strlen($u->user_pass),
        'loopbackBlocked' => is_wp_error($r) && $r->get_error_code() === 'studio_loopback_blocked',
        'cronDisabled' => defined('DISABLE_WP_CRON') && DISABLE_WP_CRON,
        'helloWorld' => (bool) get_page_by_path('hello-world', OBJECT, 'post'),
        'permalinks' => get_option('permalink_structure'),
      ]);`,
  });
  return JSON.parse(result.text) as Record<string, unknown>;
});
console.log(`✔ Sondeo interno: ${JSON.stringify(probe)}`);
if (probe.defaultPassword !== false) fail('El hash del admin aún acepta «password».');
if (probe.loopbackBlocked !== true) fail('El mu-plugin no bloquea las peticiones loopback.');
if (probe.cronDisabled !== true) fail('El cron de WordPress no está desactivado.');
if (probe.helloWorld !== false) fail('El contenido de ejemplo no se eliminó.');

await runtime.stop();
console.log('✔ Runtime detenido');
process.exit(0);
