import fs from 'node:fs';
import path from 'node:path';
import { activeLockOwner, WordPressRuntime, writeFileAtomic } from '@workspace/wordpress-runtime';

import { createApp } from './app.js';
import { loadConfig, siteUrlFor } from './config.js';
import { createLogger } from './logger.js';

const RETENTION_INTERVAL_MS = 60 * 60 * 1000;

const config = loadConfig();
const logger = createLogger(config.nodeEnv);

if (config.nodeEnv !== 'development') {
  logger.error(
    'El estudio solo funciona con NODE_ENV=development: da acceso de administrador a WordPress y no debe publicarse.',
  );
  process.exit(1);
}

const runtime = new WordPressRuntime({
  siteUrl: siteUrlFor(config),
  projectRoot: config.projectRoot,
  logger: {
    info: (message) => logger.info({ scope: 'wordpress' }, message),
    warn: (message) => logger.warn({ scope: 'wordpress' }, message),
    error: (message) => logger.error({ scope: 'wordpress' }, message),
  },
});

// Un único proceso de API por directorio SQLite: si otro vivo ya posee el sitio, no arrancamos.
const owner = activeLockOwner(runtime.paths.lockFile);
if (owner !== null) {
  logger.error(
    `Otro proceso (PID ${owner}) ya está sirviendo este sitio de WordPress. Detenlo antes de arrancar otra API sobre el mismo directorio .local/.`,
  );
  process.exit(1);
}

const { app, exports, linter } = createApp({ config, runtime, paths: runtime.paths, logger });

// Para la CLI (pnpm wp:sync / wp:export): dónde escucha la API de este proyecto.
const serverFile = path.join(runtime.paths.studioDir, 'server.json');

const server = app.listen(config.port, config.host, () => {
  writeFileAtomic(
    serverFile,
    `${JSON.stringify({ pid: process.pid, port: config.port, origin: `http://localhost:${config.port}` }, null, 2)}\n`,
  );
  logger.info(`API del estudio en http://localhost:${config.port} (origen público ${config.publicOrigin})`);
  // Arranque no bloqueante: /api/wordpress responde 503 + Retry-After hasta que esté listo.
  void runtime.start();
});

const retention = setInterval(() => {
  try {
    exports.runRetention();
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
  await runtime.stop().catch(() => undefined);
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
