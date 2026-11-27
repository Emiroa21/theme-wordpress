/** Misma forma que `Diagnostic` del contrato OpenAPI. */
export interface Diagnostic {
  severity: 'error' | 'warning';
  message: string;
  line: number;
  column: number;
  source: 'php' | 'json' | 'theme-json-schema' | 'js' | 'block-markup';
}

export interface FileDiagnostic extends Diagnostic {
  /** Ruta relativa a la raíz del proyecto, con `/`. */
  file: string;
}

/** Línea y columna (base 1) de un desplazamiento dentro de `text`. */
export function positionAt(text: string, offset: number): { line: number; column: number } {
  let line = 1;
  let lineStart = 0;
  for (let i = 0; i < offset && i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) {
      line += 1;
      lineStart = i + 1;
    }
  }
  return { line, column: offset - lineStart + 1 };
}

export const hasErrors = (diagnostics: readonly Diagnostic[]): boolean =>
  diagnostics.some((d) => d.severity === 'error');
