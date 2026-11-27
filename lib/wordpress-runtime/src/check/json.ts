import { type Diagnostic, positionAt } from './diagnostics.js';

/**
 * Desplazamiento del primer error de sintaxis JSON (o -1 si es válido).
 * JSON.parse de Node no siempre informa la posición, así que se recorre a mano.
 */
export function findJsonErrorOffset(source: string): number {
  let i = 0;
  const ws = () => {
    while (i < source.length && ' \t\n\r'.includes(source[i] ?? '')) i += 1;
  };
  const fail = (): never => {
    throw i;
  };
  const literal = (word: string) => {
    if (source.startsWith(word, i)) i += word.length;
    else fail();
  };
  const string = () => {
    i += 1;
    while (i < source.length) {
      const c = source[i];
      if (c === '"') {
        i += 1;
        return;
      }
      if (c === '\\') {
        const next = source[i + 1] ?? '';
        if (next === 'u') {
          if (!/^[0-9a-fA-F]{4}$/.test(source.slice(i + 2, i + 6))) fail();
          i += 6;
        } else if ('"\\/bfnrt'.includes(next) && next !== '') {
          i += 2;
        } else fail();
      } else if ((c ?? '').charCodeAt(0) < 0x20) fail();
      else i += 1;
    }
    fail();
  };
  const number = () => {
    const match = /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?/.exec(source.slice(i));
    if (!match || match[0] === '' || match[0] === '-') fail();
    i += match![0].length;
  };
  const value = (): void => {
    ws();
    const c = source[i];
    if (c === '{') {
      i += 1;
      ws();
      if (source[i] === '}') {
        i += 1;
        return;
      }
      for (;;) {
        ws();
        if (source[i] !== '"') fail();
        string();
        ws();
        if (source[i] !== ':') fail();
        i += 1;
        value();
        ws();
        if (source[i] === ',') i += 1;
        else if (source[i] === '}') {
          i += 1;
          return;
        } else fail();
      }
    } else if (c === '[') {
      i += 1;
      ws();
      if (source[i] === ']') {
        i += 1;
        return;
      }
      for (;;) {
        value();
        ws();
        if (source[i] === ',') i += 1;
        else if (source[i] === ']') {
          i += 1;
          return;
        } else fail();
      }
    } else if (c === '"') string();
    else if (c === 't') literal('true');
    else if (c === 'f') literal('false');
    else if (c === 'n') literal('null');
    else number();
  };
  try {
    value();
    ws();
    return i < source.length ? i : -1;
  } catch (offset) {
    return typeof offset === 'number' ? offset : 0;
  }
}

/** Parsea JSON y devuelve el valor o un diagnóstico con posición. */
export function parseJson(source: string): { value?: unknown; diagnostics: Diagnostic[] } {
  try {
    return { value: JSON.parse(source), diagnostics: [] };
  } catch (error) {
    const offset = findJsonErrorOffset(source);
    const where = positionAt(source, Math.max(0, offset));
    return {
      diagnostics: [
        {
          severity: 'error',
          source: 'json',
          message: `JSON inválido: ${(error as Error).message}`,
          ...where,
        },
      ],
    };
  }
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const schemaError = (message: string): Diagnostic => ({
  severity: 'error',
  source: 'theme-json-schema',
  message,
  line: 1,
  column: 1,
});

const schemaWarning = (message: string): Diagnostic => ({ ...schemaError(message), severity: 'warning' });

const HEX_OR_VAR = /^(#[0-9a-fA-F]{3,8}|var\(--wp--[a-z0-9-]+(--[a-z0-9-]+)*\)|rgba?\(.+\)|hsla?\(.+\)|transparent|currentcolor|inherit)$/i;
const SLUG = /^[a-z0-9-]+$/;

/**
 * Reglas estructurales de theme.json (WordPress 6.6+, versión 3). No sustituye al
 * esquema oficial completo, pero cubre los errores que rompen el tema.
 */
export function validateThemeJson(value: unknown): Diagnostic[] {
  if (!isObject(value)) return [schemaError('theme.json debe ser un objeto.')];
  const diagnostics: Diagnostic[] = [];

  if (value.version !== 3) diagnostics.push(schemaError('«version» debe ser 3 (WordPress 6.6+).'));
  if (value.$schema !== undefined && typeof value.$schema !== 'string') {
    diagnostics.push(schemaError('«$schema» debe ser una URL.'));
  }
  for (const key of ['settings', 'styles']) {
    if (value[key] !== undefined && !isObject(value[key])) {
      diagnostics.push(schemaError(`«${key}» debe ser un objeto.`));
    }
  }

  const settings = isObject(value.settings) ? value.settings : {};
  const color = isObject(settings.color) ? settings.color : {};
  if (color.palette !== undefined) {
    if (!Array.isArray(color.palette)) {
      diagnostics.push(schemaError('«settings.color.palette» debe ser una lista.'));
    } else {
      const slugs = new Set<string>();
      color.palette.forEach((entry: unknown, index) => {
        const where = `settings.color.palette[${index}]`;
        if (!isObject(entry)) return diagnostics.push(schemaError(`${where} debe ser un objeto.`));
        if (typeof entry.slug !== 'string' || !SLUG.test(entry.slug)) {
          diagnostics.push(schemaError(`${where}.slug debe ser minúsculas, números y guiones.`));
        } else if (slugs.has(entry.slug)) {
          diagnostics.push(schemaError(`${where}.slug «${entry.slug}» está repetido.`));
        } else {
          slugs.add(entry.slug);
        }
        if (typeof entry.color !== 'string' || !HEX_OR_VAR.test(entry.color.trim())) {
          diagnostics.push(schemaError(`${where}.color no es un color válido.`));
        }
        if (typeof entry.name !== 'string' || entry.name.trim() === '') {
          diagnostics.push(schemaWarning(`${where}.name debería tener un nombre visible.`));
        }
        return undefined;
      });
    }
  }

  for (const key of ['templateParts', 'customTemplates', 'patterns']) {
    if (value[key] !== undefined && !Array.isArray(value[key])) {
      diagnostics.push(schemaError(`«${key}» debe ser una lista.`));
    }
  }
  if (Array.isArray(value.templateParts)) {
    value.templateParts.forEach((part: unknown, index) => {
      if (!isObject(part) || typeof part.name !== 'string' || !SLUG.test(part.name)) {
        diagnostics.push(schemaError(`templateParts[${index}].name es obligatorio (slug).`));
      }
    });
  }
  return diagnostics;
}

/** Reglas mínimas de block.json. */
export function validateBlockJson(value: unknown): Diagnostic[] {
  if (!isObject(value)) return [schemaError('block.json debe ser un objeto.')];
  const diagnostics: Diagnostic[] = [];
  if (typeof value.name !== 'string' || !/^[a-z][a-z0-9-]*\/[a-z][a-z0-9-]*$/.test(value.name)) {
    diagnostics.push(schemaError('«name» debe tener la forma espacio/nombre.'));
  }
  if (typeof value.title !== 'string' || value.title.trim() === '') {
    diagnostics.push(schemaError('«title» es obligatorio.'));
  }
  if (value.apiVersion !== 3) diagnostics.push(schemaWarning('Se recomienda «apiVersion»: 3.'));
  return diagnostics;
}
