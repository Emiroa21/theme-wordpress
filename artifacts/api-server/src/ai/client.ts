import Anthropic from '@anthropic-ai/sdk';

import type { AiUsage } from './types.js';

export const AI_MODEL = 'claude-opus-5-5';

/** Tarifa de lista del modelo principal, en USD por millón de tokens (solo para estimar). */
const PRICE = { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 };

export interface AiProvider {
  configured(): boolean;
  create(): Anthropic;
}

/**
 * La credencial vive solo en el proceso de la API (`.env.local`): nunca se
 * devuelve, ni se registra, ni llega al navegador.
 */
export function environmentProvider(env: NodeJS.ProcessEnv = process.env): AiProvider {
  return {
    configured: () => Boolean(env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN),
    create: () => new Anthropic(),
  };
}

export function estimateCost(usage: Omit<AiUsage, 'estimatedCostUsd'>): number {
  const total =
    usage.inputTokens * PRICE.input +
    usage.outputTokens * PRICE.output +
    usage.cacheReadTokens * PRICE.cacheRead +
    usage.cacheWriteTokens * PRICE.cacheWrite;
  return Math.round(total / 100) / 10_000;
}

/** Mensaje en español para cada error del SDK. */
export function describeAiError(error: unknown): string {
  if (error instanceof Anthropic.AuthenticationError) {
    return 'La clave de la API de Anthropic no es válida. Revisa ANTHROPIC_API_KEY en .env.local.';
  }
  if (error instanceof Anthropic.PermissionDeniedError) {
    return 'Tu clave no tiene permiso para usar este modelo o esta función.';
  }
  if (error instanceof Anthropic.RateLimitError) {
    return 'Se alcanzó el límite de peticiones de la API. Espera un momento y vuelve a intentarlo.';
  }
  if (error instanceof Anthropic.APIConnectionError) {
    return 'No se pudo conectar con la API de Anthropic. Revisa tu conexión.';
  }
  if (error instanceof Anthropic.APIError) {
    return `La API de Anthropic respondió con un error${error.status ? ` (HTTP ${error.status})` : ''}: ${error.message}`;
  }
  return error instanceof Error ? error.message : 'Error desconocido.';
}
