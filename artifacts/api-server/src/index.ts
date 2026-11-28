import fs from 'node:fs';
import path from 'node:path';
import {
  acquireProcessLock,
  activeLockOwner,
  findProjectRoot,
  resolveStudioPaths,
  WordPressRuntime,
  writeFileAtomic,
} from '@workspace/wordpress-runtime';

import { createApp } from './app.js';
import { loadConfig, siteUrlFor } from './config.js';
import { createLogger } from './logger.js';

const RETENTION_INTERVAL_MS = 60 * 60 * 1000;

// Secretos locales (ignorados por Git), p. ej. ANTHROPIC_API_KEY. No sobrescriben el entorno.
const envFile = path.join(findProjectRoot(), '.env.local');
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);

const config = loadConfig();
const logger = createLogger(config.nodeEnv);

if (config.nodeEnv !== 'development') {
  logger.error(
    'El estudio solo funciona con NODE_ENV=development: da acceso de administrador a WordPress y no debe publicarse.',
  );
  process.exit(1);
}

const wordpressLogger = {
  info: (message: string) => logger.info({ scope: 'wordpress' }, message),
  warn: (message: string) => logger.warn({ scope: 'wordpress' }, message),
  error: (message: string) => logger.error({ scope: 'wordpress' }, message),
};

function refuse(message: string): never {
  logger.error(message);
  process.exit(1);
}

const globalPaths = resolveStudioPaths(config.projectRoot);
let studio: ReturnType<typeof createApp>;
try {
  // Un único proceso de API por proyecto: así nunca hay dos escritores en un mismo SQLite.
  acquireProcessLock(globalPaths.apiLockFile);
  studio = createApp({
    config,
    runtimeFactory: (site) =>
      new WordPressRuntime({
        siteUrl: siteUrlFor(config),
        projectRoot: config.projectRoot,
        site,
        logger: wordpressLogger,
      }),
    logger,
  });
} catch (error) {
  refuse(`No se pudo arrancar el estudio: ${(error as Error).message}`);
}
const { app, sites, ai, linter } = studio;

const siteLockOwner = activeLockOwner(sites.current().paths.lockFile);
if (siteLockOwner !== null) {
  refuse(`Otro proceso (PID ${siteLockOwner}) ya está sirviendo el sitio activo. Detenlo antes de arrancar la API.`);
}

// Para la CLI (pnpm wp:sync / wp:export): dónde escucha la API de este proyecto.
const serverFile = path.join(globalPaths.globalStudioDir, 'server.json');

const server = app.listen(config.port, config.host, () => {
  writeFileAtomic(
    serverFile,
    `${JSON.stringify({ pid: process.pid, port: config.port, origin: `http://localhost:${config.port}` }, null, 2)}\n`,
  );
  logger.info(`API del estudio en http://localhost:${config.port} (origen público ${config.publicOrigin})`);
  // Arranque no bloqueante: /api/wordpress responde 503 + Retry-After hasta que esté listo.
  sites.start();
});

const retention = setInterval(() => {
  try {
    sites.runRetention();
  } catch (error) {
    logger.warn({ err: error }, 'Retención: no se pudo completar la limpieza');
  }
}, RETENTION_INTERVAL_MS);
retention.unref();

let stopping = false;
async function shutdown(signal: string): Promise<void> {
  if (stopping) return;
  stopping = true;
  logger.info(`${signal}: deteniendo el estudio…`);
  clearInterval(retention);
  server.close();
  linter.dispose();
  await ai.stop().catch(() => undefined);
  await sites.stop().catch(() => undefined);
  try {
    if ((JSON.parse(fs.readFileSync(serverFile, 'utf8')) as { pid?: number }).pid === process.pid) {
      fs.rmSync(serverFile, { force: true });
    }
  } catch {
    // ya no existe
  }
  process.exit(0);
}
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
