import { findProjectRoot } from '@workspace/wordpress-runtime';

export interface ServerConfig {
  nodeEnv: string;
  port: number;
  /** Interfaz de escucha. Por defecto solo local. */
  host: string;
  /**
   * Origen que ve el navegador (el panel de Vite en desarrollo, que reenvía /api).
   * WordPress genera sus URLs absolutas con este origen.
   */
  publicOrigin: string;
  /** Orígenes aceptados en Origin/Referer para /api/studio/*. */
  allowedOrigins: string[];
  /** Hosts aceptados en la cabecera Host (protección frente a DNS rebinding). */
  allowedHosts: string[];
  projectRoot: string;
}

function normalizeOrigin(value: string): string {
  const url = new URL(value);
  return `${url.protocol}//${url.host}`;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const port = Number.parseInt(env.PORT ?? '8787', 10);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) throw new Error(`PORT inválido: ${env.PORT}`);
  const publicOrigin = normalizeOrigin(env.STUDIO_PUBLIC_ORIGIN ?? `http://localhost:${port}`);
  const extra = (env.STUDIO_ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean)
    .map(normalizeOrigin);
  const allowedOrigins = [
    ...new Set([publicOrigin, `http://localhost:${port}`, `http://127.0.0.1:${port}`, ...extra]),
  ];
  return {
    nodeEnv: env.NODE_ENV ?? 'production',
    port,
    host: env.HOST ?? '127.0.0.1',
    publicOrigin,
    allowedOrigins,
    allowedHosts: allowedOrigins.map((origin) => new URL(origin).host),
    projectRoot: findProjectRoot(),
  };
}

export const siteUrlFor = (config: Pick<ServerConfig, 'publicOrigin'>): string =>
  `${config.publicOrigin}/api/wordpress`;
