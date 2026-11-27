/**
 * Mutator de Orval: único punto por el que el panel habla con /api.
 * - Prefija la URL base `/api` (el contrato declara `servers: [{ url: /api }]`).
 * - Envía cookies del mismo origen (la API valida Origin/Referer).
 * - Devuelve el cuerpo ya parseado (los hooks generados reciben directamente el tipo 2xx).
 * - Lanza `ApiRequestError` con el cuerpo `ApiError` en respuestas no 2xx.
 */
import type { ApiError } from './generated/model';

export const API_BASE_URL = '/api';

export class ApiRequestError extends Error {
  readonly status: number;
  readonly body: ApiError | undefined;
  readonly retryAfterSeconds: number | undefined;

  constructor(status: number, body: ApiError | undefined, retryAfter: string | null) {
    super(body?.message ?? `Error HTTP ${status}`);
    this.name = 'ApiRequestError';
    this.status = status;
    this.body = body;
    const parsed = retryAfter ? Number.parseInt(retryAfter, 10) : Number.NaN;
    this.retryAfterSeconds = Number.isFinite(parsed) ? parsed : undefined;
  }

  get code(): ApiError['code'] | undefined {
    return this.body?.code;
  }
}

async function parseBody(response: Response): Promise<unknown> {
  if (response.status === 204 || response.status === 205) return undefined;
  const type = response.headers.get('content-type') ?? '';
  if (type.includes('application/json')) return response.json();
  if (type.startsWith('text/')) return response.text();
  return response.blob();
}

export async function customFetch<T>(url: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(`${API_BASE_URL}${url}`, {
    credentials: 'same-origin',
    ...options,
    headers: {
      Accept: 'application/json',
      ...options.headers,
    },
  });

  const data = await parseBody(response);

  if (!response.ok) {
    const body =
      data && typeof data === 'object' && 'code' in data ? (data as ApiError) : undefined;
    throw new ApiRequestError(response.status, body, response.headers.get('retry-after'));
  }

  return data as T;
}

export type ErrorType<E> = ApiRequestError & { body: E | undefined };
export type BodyType<B> = B;
