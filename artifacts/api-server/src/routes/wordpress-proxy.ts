import type { IncomingMessage } from 'node:http';
import type { RequestHandler } from 'express';
import { MAX_RESPONSE_BYTES, type PHPRequest, RuntimeNotReadyError } from '@workspace/wordpress-runtime';

import { HttpError } from '../errors.js';
import type { StudioRuntime } from '../services/types.js';

/** Cabeceras de salto a salto que no se reenvían. */
const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'content-length',
]);

async function readRawBody(req: IncomingMessage, limit: number): Promise<Uint8Array> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = chunk as Buffer;
    size += buffer.length;
    if (size > limit) {
      throw new HttpError(413, 'FILE_TOO_LARGE', 'La petición supera el máximo de 64 MiB del estudio.');
    }
    chunks.push(buffer);
  }
  return new Uint8Array(Buffer.concat(chunks));
}

/**
 * Proxy HTTP crudo hacia WordPress. Se monta ANTES de los analizadores de cuerpo
 * para no alterar cookies, subidas binarias ni JSON de la REST API. Cada petición
 * pasa por la cola serializada del runtime.
 */
export function wordpressProxy(activeRuntime: () => StudioRuntime): RequestHandler {
  return async (req, res) => {
    const runtime = activeRuntime();
    if (!runtime.isReady()) {
      const status = runtime.getStatus();
      throw new RuntimeNotReadyError(status.state, status.error);
    }
    const method = req.method.toUpperCase();
    const body = method === 'GET' || method === 'HEAD' ? undefined : await readRawBody(req, MAX_RESPONSE_BYTES);

    const headers: Record<string, string> = {};
    for (const [name, value] of Object.entries(req.headers)) {
      if (value === undefined || HOP_BY_HOP.has(name)) continue;
      headers[name] = Array.isArray(value) ? value.join(', ') : value;
    }

    const request: PHPRequest = {
      url: req.originalUrl,
      method: method as PHPRequest['method'],
      headers,
      ...(body && body.byteLength > 0 ? { body } : {}),
    };
    const response = await runtime.request(request);

    res.status(response.httpStatusCode);
    for (const [name, values] of Object.entries(response.headers)) {
      if (HOP_BY_HOP.has(name.toLowerCase())) continue;
      res.setHeader(name, name.toLowerCase() === 'set-cookie' ? values : values.join(', '));
    }
    res.end(method === 'HEAD' ? undefined : Buffer.from(response.bytes));
  };
}
