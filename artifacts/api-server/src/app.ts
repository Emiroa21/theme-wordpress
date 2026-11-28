import express, { type Express } from 'express';
import type { Logger } from 'pino';
import { pinoHttp } from 'pino-http';
import { BlueprintError, PhpLinter, SerialQueue } from '@workspace/wordpress-runtime';

import { type AiProvider, environmentProvider } from './ai/client.js';
import { type AiLimits, AiManager } from './ai/manager.js';
import type { ServerConfig } from './config.js';
import { errorHandler, HttpError } from './errors.js';
import { developmentOnly, hostGuard, sameOrigin } from './middleware/guards.js';
import { aiRouter } from './routes/ai.js';
import { sitesRouter } from './routes/sites.js';
import { studioRouter } from './routes/studio.js';
import { wordpressProxy } from './routes/wordpress-proxy.js';
import { SiteManager } from './services/sites.js';
import type { DiskFree } from './services/storage.js';
import type { ManagedRuntime } from './services/types.js';

export interface AppDeps {
  config: ServerConfig;
  /** Crea el WordPress de un sitio (sin arrancarlo). */
  runtimeFactory: (slug: string) => ManagedRuntime;
  logger: Logger;
  linter?: PhpLinter;
  /** Inyectable en pruebas. */
  diskFree?: DiskFree;
  /** Inyectables en pruebas. */
  aiProvider?: AiProvider;
  aiLimits?: AiLimits;
}

export interface StudioApp {
  app: Express;
  sites: SiteManager;
  ai: AiManager;
  linter: PhpLinter;
}

export function createApp(deps: AppDeps): StudioApp {
  const { config, logger } = deps;
  let ai: AiManager | undefined;
  const sites = new SiteManager({
    projectRoot: config.projectRoot,
    runtimeFactory: deps.runtimeFactory,
    ...(deps.diskFree ? { diskFree: deps.diskFree } : {}),
    onError: (error) => logger.error({ err: error }, 'No se pudo detener el sitio anterior'),
    isBusy: () => ai?.isRunning() ?? false,
  });
  const writes = new SerialQueue();
  const linter = deps.linter ?? new PhpLinter(config.projectRoot);
  ai = new AiManager({
    sites,
    writes,
    linter,
    provider: deps.aiProvider ?? environmentProvider(),
    ...(deps.aiLimits ? { limits: deps.aiLimits } : {}),
    onError: (error) => logger.error({ err: error }, 'Fallo inesperado en una ejecución de IA'),
  });

  const app = express();
  app.disable('x-powered-by');
  app.set('etag', false);
  app.use(hostGuard(config));

  app.get('/api/healthz', (_req, res) => {
    res.json({ status: 'ok' });
  });

  // Proxy crudo: antes de cualquier analizador de cuerpo.
  app.use('/api/wordpress', wordpressProxy(() => sites.current().runtime));

  app.use(
    '/api/studio',
    pinoHttp({ logger, quietReqLogger: true, customLogLevel: (_req, res) => (res.statusCode >= 500 ? 'error' : 'info') }),
    developmentOnly(config),
    sameOrigin(config),
    express.json({ limit: '2mb' }),
  );
  // Las comprobaciones anteriores ya cubren todo lo que cuelga de /api/studio.
  app.use('/api/studio/sites', sitesRouter({ sites, writes }));
  app.use('/api/studio/ai', aiRouter(ai));
  app.use('/api/studio', studioRouter({ sites, linter, writes }));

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

  return { app, sites, ai, linter };
}
