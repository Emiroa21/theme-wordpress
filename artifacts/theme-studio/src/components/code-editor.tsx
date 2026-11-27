import { css } from '@codemirror/lang-css';
import { html } from '@codemirror/lang-html';
import { javascript } from '@codemirror/lang-javascript';
import { json } from '@codemirror/lang-json';
import { markdown } from '@codemirror/lang-markdown';
import { php } from '@codemirror/lang-php';
import { type Diagnostic as CmDiagnostic, lintGutter, setDiagnostics } from '@codemirror/lint';
import { Prec } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import CodeMirror from '@uiw/react-codemirror';
import type { Diagnostic, FileLanguage } from '@workspace/api-client-react';
import { useEffect, useMemo, useRef } from 'react';

function languageExtension(language: FileLanguage) {
  switch (language) {
    case 'php':
      return php();
    case 'json':
      return json();
    case 'js':
      return javascript({ jsx: true });
    case 'ts':
      return javascript({ jsx: true, typescript: true });
    case 'css':
      return css();
    case 'html':
      return html();
    case 'markdown':
      return markdown();
    default:
      return [];
  }
}

/** Convierte diagnósticos del servidor (línea/columna, base 1) en rangos del editor. */
function toCodeMirror(view: EditorView, diagnostics: Diagnostic[]): CmDiagnostic[] {
  const { doc } = view.state;
  return diagnostics.map((d) => {
    const line = doc.line(Math.min(Math.max(d.line, 1), doc.lines));
    const from = Math.min(line.from + Math.max(d.column - 1, 0), line.to);
    // Si el servidor solo da la línea (columna 1), se marca la línea entera.
    const to = d.column <= 1 ? Math.max(line.to, from) : Math.min(from + 1, line.to);
    return { from, to: to === from && to < doc.length ? to + 1 : to, severity: d.severity, message: d.message, source: d.source };
  });
}

export function CodeEditor({
  value,
  language,
  diagnostics,
  onChange,
  onSave,
  readOnly,
}: {
  value: string;
  language: FileLanguage;
  diagnostics: Diagnostic[];
  onChange: (value: string) => void;
  onSave: () => void;
  readOnly?: boolean;
}) {
  const viewRef = useRef<EditorView | null>(null);
  const saveRef = useRef(onSave);
  saveRef.current = onSave;

  const extensions = useMemo(
    () => [
      languageExtension(language),
      lintGutter(),
      EditorView.lineWrapping,
      Prec.highest(
        keymap.of([
          {
            key: 'Mod-s',
            preventDefault: true,
            run: () => {
              saveRef.current();
              return true;
            },
          },
        ]),
      ),
    ],
    [language],
  );

  useEffect(() => {
    const view = viewRef.current;
    if (view) view.dispatch(setDiagnostics(view.state, toCodeMirror(view, diagnostics)));
  }, [diagnostics, value]);

  return (
    <CodeMirror
      value={value}
      height="100%"
      className="h-full"
      theme="light"
      readOnly={readOnly}
      extensions={extensions}
      basicSetup={{ foldGutter: true, highlightActiveLine: true, tabSize: language === 'php' ? 4 : 2 }}
      onChange={onChange}
      onCreateEditor={(view) => {
        viewRef.current = view;
        view.dispatch(setDiagnostics(view.state, toCodeMirror(view, diagnostics)));
      }}
      aria-label="Editor de código"
    />
  );
}
