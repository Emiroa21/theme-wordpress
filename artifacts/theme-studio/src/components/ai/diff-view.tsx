import { unifiedMergeView } from '@codemirror/merge';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import CodeMirror from '@uiw/react-codemirror';
import { useMemo } from 'react';

/** Diferencia unificada de solo lectura (antes → ahora). Se carga de forma diferida. */
export default function DiffView({ before, current }: { before: string; current: string }) {
  const extensions = useMemo(
    () => [
      EditorView.lineWrapping,
      EditorState.phrases.of({ '$ unchanged lines': '$ líneas sin cambios' }),
      unifiedMergeView({ original: before, mergeControls: false, collapseUnchanged: { margin: 3, minSize: 8 } }),
    ],
    [before],
  );
  return (
    <CodeMirror
      value={current}
      theme="light"
      readOnly
      editable={false}
      extensions={extensions}
      basicSetup={{ highlightActiveLine: false, highlightActiveLineGutter: false }}
      aria-label="Diferencias"
    />
  );
}
