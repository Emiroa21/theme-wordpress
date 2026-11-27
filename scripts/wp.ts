/**
 * CLI del estudio:
 *   pnpm wp:status
 *   pnpm wp:check
 *   pnpm wp:reset --confirm-delete-local-data
 *   pnpm wp:sync                  (pide la sincronización a la API en marcha)
 *   pnpm wp:export <tipo> [--sql-target=mysql84|mariadb1011] [--out=archivo]
 *
 * La CLI nunca arranca un segundo WordPress sobre el mismo SQLite: lee el estado
 * que escribe el runtime y, para acciones sobre el sitio, delegará en la API.
 */
import fs from 'node:fs';
import path from 'node:path';

import {
  activeLockOwner,
  isProcessAlive,
  checkProject,
  formatCheckReport,
  readStatusFile,
  resolveStudioPaths,
} from '@workspace/wordpress-runtime';

const COMMANDS = ['status', 'sync', 'export', 'check', 'reset'] as const;
type Command = (typeof COMMANDS)[number];
const EXPORT_TYPES = ['theme', 'plugin', 'puente', 'backup', 'sql'] as const;

function fail(message: string): never {
  console.error(`✖ ${message}`);
  process.exit(1);
}

const isCommand = (value: string | undefined): value is Command =>
  COMMANDS.includes(value as Command);

const [, , command, ...args] = process.argv;
if (!isCommand(command)) fail(`Comando desconocido. Usa: ${COMMANDS.join(', ')}`);

const paths = resolveStudioPaths();

function status(): void {
  const { status: current, running } = readStatusFile(paths.statusFile);
  if (!current) {
    console.log('WordPress: sin datos (el runtime no se ha iniciado nunca en este proyecto).');
    return;
  }
  const state = running ? current.state : 'detenido';
  const labels: Record<string, string> = {
    starting: 'iniciando',
    ready: 'listo',
    error: 'error',
    detenido: 'detenido',
  };
  console.log(`WordPress: ${labels[state] ?? state}`);
  if (current.wordpressVersion) console.log(`  WordPress ${current.wordpressVersion} · PHP ${current.phpVersion ?? '?'}`);
  console.log(`  URL: ${current.siteUrl}`);
  console.log(`  PID: ${current.pid}${running ? '' : ' (no activo)'}`);
  if (current.startedAt) console.log(`  Arranque: ${current.startedAt}`);
  if (current.error) console.log(`  Error: ${current.error}`);
  if (current.stoppedAt) console.log(`  Detenido: ${current.stoppedAt}`);
}

async function check(): Promise<void> {
  const report = await checkProject(paths.projectRoot);
  console.log(formatCheckReport(report));
  if (!report.ok) process.exit(1);
}

function reset(): void {
  if (!args.includes('--confirm-delete-local-data')) {
    fail(
      'wp:reset borra usuarios, medios, base SQLite, exportaciones y copias locales (no toca las fuentes). ' +
        'Repite con --confirm-delete-local-data',
    );
  }
  const owner = activeLockOwner(paths.lockFile);
  if (owner !== null || readStatusFile(paths.statusFile).running) {
    fail(`El runtime está en marcha${owner ? ` (PID ${owner})` : ''}. Detén la API antes de resetear.`);
  }
  const targets = [paths.siteDir, paths.studioDir].filter((dir) => fs.existsSync(dir));
  if (targets.length === 0) {
    console.log('No hay datos locales que borrar.');
    return;
  }
  for (const dir of targets) {
    fs.rmSync(dir, { recursive: true, force: true });
    console.log(`  borrado ${dir}`);
  }
  console.log('✔ Datos locales eliminados. El próximo arranque instala un sitio limpio y aplica studio.blueprint.json.');
  console.log('  (Se conserva la caché de descargas en .local/cache.)');
}

interface ServerInfo {
  pid: number;
  port: number;
}

/** Llama a la API del estudio en marcha (la CLI nunca abre el SQLite por su cuenta). */
async function callApi(method: string, route: string, body?: unknown): Promise<Response> {
  const file = path.join(paths.studioDir, 'server.json');
  let server: ServerInfo;
  try {
    server = JSON.parse(fs.readFileSync(file, 'utf8')) as ServerInfo;
  } catch {
    fail('La API del estudio no está en marcha. Arráncala con «pnpm dev».');
  }
  if (!isProcessAlive(server.pid)) fail('La API del estudio no está en marcha. Arráncala con «pnpm dev».');
  const origin = `http://127.0.0.1:${server.port}`;
  try {
    return await fetch(`${origin}/api/studio${route}`, {
      method,
      headers: { Origin: origin, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  } catch (error) {
    fail(`No se pudo contactar con la API en ${origin}: ${(error as Error).message}`);
  }
}

async function failFromResponse(response: Response): Promise<never> {
  const error = (await response.json().catch(() => ({}))) as { code?: string; message?: string; diagnostics?: unknown[] };
  fail(`${error.message ?? `HTTP ${response.status}`}${error.code ? ` [${error.code}]` : ''}`);
}

async function sync(): Promise<void> {
  const response = await callApi('POST', '/sync');
  if (!response.ok) await failFromResponse(response);
  const result = (await response.json()) as { templates: string[]; parts: string[]; globalStyles: boolean; warnings: string[] };
  console.log(`✔ Tema sincronizado: ${result.templates.length} plantillas, ${result.parts.length} partes${result.globalStyles ? ', estilos globales' : ''}.`);
  for (const t of result.templates) console.log(`  templates/${t}.html`);
  for (const p of result.parts) console.log(`  parts/${p}.html`);
  for (const w of result.warnings) console.log(`  ⚠ ${w}`);
}

async function exportPackage(): Promise<void> {
  const type = args[0];
  if (!type || !EXPORT_TYPES.includes(type as (typeof EXPORT_TYPES)[number])) {
    fail(`Tipo de exportación inválido. Usa: ${EXPORT_TYPES.join(', ')}`);
  }
  const option = (name: string) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
  const sqlTarget = option('sql-target');
  if (sqlTarget && !['mysql84', 'mariadb1011'].includes(sqlTarget)) fail('--sql-target debe ser mysql84 o mariadb1011');
  const response = await callApi('POST', '/export', { type, ...(sqlTarget ? { sqlTarget } : {}) });
  if (!response.ok) await failFromResponse(response);
  const record = (await response.json()) as { id: string; fileName: string; sizeBytes: number };
  const extension = type === 'sql' ? 'sql' : 'zip';
  console.log(`✔ Exportación creada: ${record.fileName} (${(record.sizeBytes / 1024).toFixed(1)} KiB)`);
  const out = option('out');
  if (!out) {
    console.log(`  Guardada en ${path.join(paths.exportsDir, `${record.id}.${extension}`)}`);
    console.log('  Descárgala desde el panel (Exportaciones) o repite con --out=archivo.');
    return;
  }
  const download = await callApi('GET', `/download/${record.id}`);
  if (!download.ok) await failFromResponse(download);
  const target = path.resolve(out);
  const partial = `${target}.partial`;
  fs.writeFileSync(partial, Buffer.from(await download.arrayBuffer()), { mode: 0o600 });
  fs.renameSync(partial, target);
  console.log(`  Descargada en ${target}`);
  if (type === 'backup' || type === 'sql') console.log('  ⚠ Contiene datos privados (usuarios, hashes): no la compartas.');
}

switch (command) {
  case 'status':
    status();
    break;
  case 'check':
    await check();
    break;
  case 'reset':
    reset();
    break;
  case 'export':
    await exportPackage();
    break;
  case 'sync':
    await sync();
    break;
}
