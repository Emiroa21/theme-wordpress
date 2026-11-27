import { ApiRequestError, type Diagnostic } from '@workspace/api-client-react';

/** Mensaje en español para mostrar al usuario a partir de cualquier error. */
export function errorMessage(error: unknown): string {
  if (error instanceof ApiRequestError) {
    if (error.status === 503) return error.body?.message ?? 'WordPress todavía está arrancando.';
    return error.body?.message ?? `Error del servidor (HTTP ${error.status}).`;
  }
  if (error instanceof TypeError) return 'No se pudo contactar con la API del estudio. ¿Está en marcha «pnpm dev»?';
  if (error instanceof Error) return error.message;
  return 'Error desconocido.';
}

/** Diagnósticos de una respuesta 422 (ValidationFailed), si los hay. */
export function errorDiagnostics(error: unknown): Diagnostic[] {
  if (error instanceof ApiRequestError && error.body && 'diagnostics' in error.body) {
    const list = (error.body as { diagnostics?: unknown }).diagnostics;
    return Array.isArray(list) ? (list as Diagnostic[]) : [];
  }
  return [];
}

export const isApiError = (error: unknown, code: string): boolean =>
  error instanceof ApiRequestError && error.code === code;
