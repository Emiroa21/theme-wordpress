import type { ErrorRequestHandler } from 'express';
import type { Logger } from 'pino';
import { ZodError } from 'zod';
import {
  InternalScriptError,
  ResponseTooLargeError,
  RuntimeNotReadyError,
  RETRY_AFTER_SECONDS,
} from '@workspace/wordpress-runtime';

/** Códigos de `ApiErrorCode` del contrato. */
export type ApiErrorCode =
  | 'BAD_REQUEST'
  | 'FORBIDDEN_ORIGIN'
  | 'NOT_DEVELOPMENT'
  | 'NOT_FOUND'
  | 'PATH_OUTSIDE_ROOT'
  | 'FILE_TOO_LARGE'
  | 'FILE_CHANGED'
  | 'VALIDATION_FAILED'
  | 'RUNTIME_STARTING'
  | 'RUNTIME_ERROR'
  | 'SYNC_FAILED'
  | 'CIRCULAR_REFERENCE'
  | 'EXPORT_FAILED'
  | 'EXPORT_IN_USE'
  | 'EXPORT_SPACE_LIMIT'
  | 'CONFIRMATION_REQUIRED'
  | 'BUSY'
  | 'SITE_EXISTS'
  | 'SITE_ACTIVE'
  | 'SITE_CHANGED'
  | 'SITE_IN_USE'
  | 'AI_NOT_CONFIGURED'
  | 'AI_BUSY'
  | 'INTERNAL';

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: ApiErrorCode,
    message: string,
    readonly details?: Record<string, unknown>,
    readonly headers?: Record<string, string>,
    /** Campos extra al nivel superior del cuerpo (p. ej. `diagnostics` de ValidationFailed). */
    readonly extra?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

/** Límite de espacio de exportación superado (HTTP 507). */
export class SpaceLimitError extends HttpError {
  constructor(message: string, details?: Record<string, unknown>) {
    super(507, 'EXPORT_SPACE_LIMIT', message, details);
    this.name = 'SpaceLimitError';
  }
}

const SCRIPT_CODE_STATUS: Record<string, [number, ApiErrorCode]> = {
  CIRCULAR_REFERENCE: [409, 'CIRCULAR_REFERENCE'],
  EXPORT_SPACE_LIMIT: [507, 'EXPORT_SPACE_LIMIT'],
  BAD_REQUEST: [400, 'BAD_REQUEST'],
  EXPORT_FAILED: [500, 'EXPORT_FAILED'],
  RUNTIME_ERROR: [500, 'RUNTIME_ERROR'],
};

/** Convierte cualquier error en un `HttpError` con mensaje para el usuario. */
export function toHttpError(error: unknown): HttpError {
  if (error instanceof HttpError) return error;
  if (error instanceof RuntimeNotReadyError) {
    return error.state === 'error'
      ? new HttpError(503, 'RUNTIME_ERROR', error.message)
      : new HttpError(503, 'RUNTIME_STARTING', error.message, undefined, {
          'Retry-After': String(RETRY_AFTER_SECONDS),
        });
  }
  if (error instanceof ZodError) {
    return new HttpError(400, 'BAD_REQUEST', 'Datos de la petición inválidos.', {
      issues: error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
    });
  }
  if (error instanceof InternalScriptError) {
    const [status, code] = SCRIPT_CODE_STATUS[error.code ?? ''] ?? [500, 'INTERNAL'];
    return new HttpError(status, code, error.detail);
  }
  if (error instanceof ResponseTooLargeError) {
    return new HttpError(500, 'INTERNAL', error.message);
  }
  return new HttpError(500, 'INTERNAL', 'Error interno del estudio.');
}

export function errorHandler(logger: Logger): ErrorRequestHandler {
  return (error, _req, res, next) => {
    if (res.headersSent) return next(error);
    const httpError = toHttpError(error);
    if (httpError.status >= 500 && httpError.status !== 503 && httpError.status !== 507) {
      logger.error({ err: error }, httpError.message);
    }
    for (const [name, value] of Object.entries(httpError.headers ?? {})) res.setHeader(name, value);
    res.status(httpError.status).json({
      code: httpError.code,
      message: httpError.message,
      ...(httpError.details ? { details: httpError.details } : {}),
      ...httpError.extra,
    });
  };
}
