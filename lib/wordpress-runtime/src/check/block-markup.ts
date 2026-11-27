import { type Diagnostic, positionAt } from './diagnostics.js';

/**
 * Tokenizador de comentarios de bloque equivalente al del parser oficial de
 * Gutenberg (@wordpress/block-serialization-default-parser).
 * Grupos: 1 cierre, 2 espacio de nombres, 3 nombre, 4 atributos JSON, 6 autocierre.
 */
const BLOCK_TOKEN =
  /<!--\s+(\/)?wp:([a-z][a-z0-9_-]*\/)?([a-z][a-z0-9_-]*)\s+({(?:(?=([^}]+|}+(?=})|(?!}\s+\/?-->)[^])*)\5|[^]*?)}\s+)?(\/)?-->/g;

/** Comentarios que parecen de bloque pero no cumplen la gramática. */
const SUSPICIOUS = /<!--\s*\/?wp:/g;

/** Sustituye bloques `<?php … ?>` por espacios (mantiene saltos de línea y posiciones). */
export function maskPhp(source: string): string {
  return source.replace(/<\?(?:php|=)[\s\S]*?(?:\?>|$)/g, (chunk) => chunk.replace(/[^\n]/g, ' '));
}

/**
 * Valida que los comentarios de bloque estén bien formados, balanceados y con
 * atributos JSON válidos. Para patrones .php se pasa el texto con `maskPhp`.
 */
export function validateBlockMarkup(source: string): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  const stack: { name: string; offset: number }[] = [];
  const matchedOffsets = new Set<number>();
  const at = (offset: number) => positionAt(source, offset);

  for (const match of source.matchAll(BLOCK_TOKEN)) {
    const offset = match.index;
    matchedOffsets.add(offset);
    const [, closer, namespace, rawName, attrs, , selfClosing] = match;
    const name = `${namespace ?? 'core/'}${rawName ?? ''}`;

    if (attrs !== undefined) {
      try {
        const parsed: unknown = JSON.parse(attrs);
        if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new Error('los atributos deben ser un objeto');
        }
      } catch (error) {
        diagnostics.push({
          severity: 'error',
          source: 'block-markup',
          message: `Atributos JSON inválidos en «${name}»: ${(error as Error).message}`,
          ...at(offset),
        });
      }
    }

    if (closer) {
      if (attrs !== undefined || selfClosing) {
        diagnostics.push({
          severity: 'error',
          source: 'block-markup',
          message: `El cierre de «${name}» no admite atributos ni autocierre.`,
          ...at(offset),
        });
      }
      const open = stack.pop();
      if (!open) {
        diagnostics.push({
          severity: 'error',
          source: 'block-markup',
          message: `Cierre «/${name}» sin apertura.`,
          ...at(offset),
        });
      } else if (open.name !== name) {
        diagnostics.push({
          severity: 'error',
          source: 'block-markup',
          message: `Se esperaba el cierre de «${open.name}» y llegó «/${name}».`,
          ...at(offset),
        });
      }
    } else if (!selfClosing) {
      stack.push({ name, offset });
    }
  }

  for (const open of stack) {
    diagnostics.push({
      severity: 'error',
      source: 'block-markup',
      message: `El bloque «${open.name}» no se cierra.`,
      ...at(open.offset),
    });
  }

  for (const match of source.matchAll(SUSPICIOUS)) {
    if (!matchedOffsets.has(match.index)) {
      diagnostics.push({
        severity: 'error',
        source: 'block-markup',
        message: 'Comentario de bloque mal formado (revisa espacios, nombre y «-->»).',
        ...at(match.index),
      });
    }
  }

  return diagnostics.sort((a, b) => a.line - b.line || a.column - b.column);
}
