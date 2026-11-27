import { pino, type Logger } from 'pino';

/** Logs estructurados; en desarrollo, legibles con pino-pretty. Nunca registra secretos. */
export function createLogger(nodeEnv: string): Logger {
  return pino({
    level: process.env.LOG_LEVEL ?? 'info',
    redact: {
      paths: ['req.headers.cookie', 'req.headers.authorization', 'res.headers["set-cookie"]'],
      censor: '[oculto]',
    },
    ...(nodeEnv === 'development'
      ? { transport: { target: 'pino-pretty', options: { colorize: true, translateTime: 'HH:MM:ss' } } }
      : {}),
  });
}
