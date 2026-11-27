import express, { type Express } from 'express';
import type { Logger } from 'pino';
import { pinoHttp } from 'pino-http';
import { BlueprintError, PhpLinter, SerialQueue, type StudioPaths } from '@workspace/wordpress-runtime';

import type { ServerConfig } from './config.js';
import { errorHandler, HttpError } from './errors.js';
import { developmentOnly, hostGuard, sameOrigin } from './middleware/guards.js';
import { studioRouter } from './routes/studio.js';
import { wordpressProxy } from './routes/wordpress-proxy.js';
import { ExportManager } from './services/exports.js';
import { StateStore } from './services/state-store.js';
import { type DiskFree, StorageGuard } from './services/storage.js';
import { syncTheme } from './services/theme-sync.js';
import type { StudioRuntime } from './services/types.js';

export interface AppDeps {
  config: ServerConfig;
  runtime: StudioRuntime;
  paths: StudioPaths;
  logger: Logger;
  linter?: PhpLinter;
  /** Inyectable en pruebas. */
  diskFree?: DiskFree;
}

export interface StudioApp {
  app: Express;
  exports: ExportManager;
  store: StateStore;
  linter: PhpLinter;
}

export function createApp(deps: AppDeps): StudioApp {
  const { config, runtime, paths, logger } = deps;
  const store = new StateStore(paths.studioDir);
  const storage = new StorageGuard(paths, store, deps.diskFree);
  const writes = new SerialQueue();
  const exports = new ExportManager({
    paths,
    store,
    storage,
    runtime,
    syncTheme: () => syncTheme(runtime, paths),
  });
  exports.init();
  const linter = deps.linter ?? new PhpLinter(paths.projectRoot);

  const app = express();
  app.disable('x-powered-by');
  app.set('etag', false);
  app.use(hostGuard(config));

  app.get('/api/healthz', (_req, res) => {
    res.json({ status: 'ok' });
  });

  // Proxy crudo: antes de cualquier analizador de cuerpo.
  app.use('/api/wordpress', wordpressProxy(runtime));

  app.use(
    '/api/studio',
    pinoHttp({ logger, quietReqLogger: true, customLogLevel: (_req, res) => (res.statusCode >= 500 ? 'error' : 'info') }),
    developmentOnly(config),
    sameOrigin(config),
    express.json({ limit: '2mb' }),
    studioRouter({ paths, runtime, store, storage, exports, linter, writes }),
  );

  app.use('/api', (_req, _res, next) => next(new HttpError(404, 'NOT_FOUND', 'Ruta no encontrada.')));

  // Errores de blueprint → 400 con el detalle.
  app.use(((error, _req, _res, next) => {
    if (error instanceof BlueprintError) return next(new HttpError(400, 'BAD_REQUEST', error.message));
    if (error instanceof SyntaxError && 'body' in error) {
      return next(new HttpError(400, 'BAD_REQUEST', 'El cuerpo JSON no es válido.'));
    }
    next(error);
  }) as express.ErrorRequestHandler);
  app.use(errorHandler(logger));

  return { app, exports, store, linter };
}
