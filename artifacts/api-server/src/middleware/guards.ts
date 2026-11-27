import type { RequestHandler } from 'express';

import type { ServerConfig } from '../config.js';
import { HttpError } from '../errors.js';

/**
 * Protección frente a DNS rebinding: la cabecera Host debe ser uno de los
 * orígenes conocidos (localhost/127.0.0.1 y el origen público configurado).
 * Se aplica a toda la API, incluido el proxy de WordPress.
 */
export function hostGuard(config: ServerConfig): RequestHandler {
  const allowed = new Set(config.allowedHosts.map((host) => host.toLowerCase()));
  return (req, _res, next) => {
    const host = (req.headers.host ?? '').toLowerCase();
    if (!allowed.has(host)) {
      return next(new HttpError(403, 'FORBIDDEN_ORIGIN', 'Host no permitido para el estudio.'));
    }
    next();
  };
}

/** Las rutas del estudio solo existen con NODE_ENV=development (404 en otro caso). */
export function developmentOnly(config: ServerConfig): RequestHandler {
  return (_req, _res, next) => {
    if (config.nodeEnv !== 'development') {
      return next(new HttpError(404, 'NOT_DEVELOPMENT', 'El estudio solo funciona en modo desarrollo.'));
    }
    next();
  };
}

function originOf(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return `${url.protocol}//${url.host}`;
  } catch {
    return 'invalid';
  }
}

/**
 * Comprobación de mismo origen para /api/studio/*:
 * - Si llega Origin o Referer, debe ser un origen permitido.
 * - Las peticiones que modifican estado (no GET/HEAD) exigen Origin o Referer.
 * - `Sec-Fetch-Site: cross-site` se rechaza siempre.
 * No sustituye una autenticación: el estudio debe mantenerse privado.
 */
export function sameOrigin(config: ServerConfig): RequestHandler {
  const allowed = new Set(config.allowedOrigins);
  return (req, _res, next) => {
    const fetchSite = req.headers['sec-fetch-site'];
    if (fetchSite === 'cross-site') {
      return next(new HttpError(403, 'FORBIDDEN_ORIGIN', 'Petición desde otro sitio rechazada.'));
    }
    const origin = originOf(req.headers.origin) ?? originOf(req.headers.referer);
    if (origin !== null && !allowed.has(origin)) {
      return next(new HttpError(403, 'FORBIDDEN_ORIGIN', 'Origen no permitido para el estudio.'));
    }
    const safe = req.method === 'GET' || req.method === 'HEAD';
    if (!safe && origin === null) {
      return next(
        new HttpError(403, 'FORBIDDEN_ORIGIN', 'Falta la cabecera Origin en una petición que modifica datos.'),
      );
    }
    next();
  };
}
