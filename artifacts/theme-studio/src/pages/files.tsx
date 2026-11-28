import * as Dialog from '@radix-ui/react-dialog';
import { useQueryClient } from '@tanstack/react-query';
import {
  type Diagnostic,
  type FileNode,
  type FileTree,
  getGetFileQueryKey,
  getListFilesQueryKey,
  type SourceRoot,
  useGetFile,
  useListFiles,
  useSaveFile,
  useValidateFile,
} from '@workspace/api-client-react';
import { clsx } from 'clsx';
import { AlertCircle, AlertTriangle, CheckCircle2, ChevronRight, FileCode2, FilePlus2, Folder, Loader2, RotateCcw, Save } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearch } from 'wouter';

import { CodeEditor } from '../components/code-editor';
import { useToast } from '../components/toast';
import { Alert, Badge, Button, Field, Input, PageHeader, Spinner } from '../components/ui';
import { errorDiagnostics, errorMessage, isApiError } from '../lib/errors';
import { formatBytes } from '../lib/format';
import { useInvalidateStudio, useStudio } from '../lib/studio';

interface Selection {
  root: SourceRoot;
  path: string;
  isNew?: boolean;
}

const EDITABLE = /\.(php|json|m?js|cjs|jsx|tsx?|s?css|html|md|txt|svg|pot?)$/i;

function languageFromPath(path: string) {
  const ext = path.split('.').pop()?.toLowerCase() ?? '';
  const map: Record<string, 'php' | 'json' | 'js' | 'ts' | 'css' | 'html' | 'markdown' | 'text'> = {
    php: 'php', json: 'json', js: 'js', mjs: 'js', cjs: 'js', jsx: 'js', ts: 'ts', tsx: 'ts',
    css: 'css', scss: 'css', html: 'html', md: 'markdown',
  };
  return map[ext] ?? 'text';
}

function TreeNodes({ nodes, root, depth, selected, onSelect }: { nodes: FileNode[]; root: SourceRoot; depth: number; selected: Selection | null; onSelect: (s: Selection) => void }) {
  return (
    <ul role="group">
      {nodes.map((node) =>
        node.type === 'directory' ? (
          <TreeDirectory key={node.path} node={node} root={root} depth={depth} selected={selected} onSelect={onSelect} />
        ) : (
          <li key={node.path} role="treeitem" aria-selected={selected?.root === root && selected.path === node.path}>
            <button
              type="button"
              onClick={() => onSelect({ root, path: node.path })}
              style={{ paddingLeft: depth * 12 + 22 }}
              className={clsx(
                'flex w-full items-center gap-1.5 rounded-md py-1 pr-2 text-left text-[13px]',
                selected?.root === root && selected.path === node.path
                  ? 'bg-accent/10 font-medium text-accent'
                  : 'text-zinc-700 hover:bg-zinc-100',
              )}
            >
              <FileCode2 className="size-3.5 shrink-0 text-zinc-400" aria-hidden />
              <span className="truncate">{node.name}</span>
            </button>
          </li>
        ),
      )}
    </ul>
  );
}

function TreeDirectory({ node, root, depth, selected, onSelect }: { node: FileNode; root: SourceRoot; depth: number; selected: Selection | null; onSelect: (s: Selection) => void }) {
  const containsSelected = selected?.root === root && selected.path.startsWith(`${node.path}/`);
  const [open, setOpen] = useState(depth < 1 || containsSelected);
  useEffect(() => {
    if (containsSelected) setOpen(true);
  }, [containsSelected]);
  return (
    <li role="treeitem" aria-expanded={open}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        style={{ paddingLeft: depth * 12 + 6 }}
        className="flex w-full items-center gap-1 rounded-md py-1 pr-2 text-left text-[13px] text-zinc-700 hover:bg-zinc-100"
      >
        <ChevronRight className={clsx('size-3.5 shrink-0 text-zinc-400 transition', open && 'rotate-90')} aria-hidden />
        <Folder className="size-3.5 shrink-0 text-zinc-400" aria-hidden />
        <span className="truncate">{node.name}</span>
      </button>
      {open && node.children && (
        <TreeNodes nodes={node.children} root={root} depth={depth + 1} selected={selected} onSelect={onSelect} />
      )}
    </li>
  );
}

function FileTreePanel({ trees, selected, onSelect }: { trees: FileTree[]; selected: Selection | null; onSelect: (s: Selection) => void }) {
  return (
    <div role="tree" aria-label="Archivos del tema y del plugin" className="space-y-4">
      {trees.map((tree) => (
        <div key={tree.root}>
          <p className="mb-1 px-2 text-[11px] font-semibold tracking-wide text-zinc-500 uppercase">{tree.label}</p>
          {tree.nodes.length === 0 ? (
            <p className="px-2 text-xs text-zinc-400">Carpeta vacía</p>
          ) : (
            <TreeNodes nodes={tree.nodes} root={tree.root} depth={0} selected={selected} onSelect={onSelect} />
          )}
        </div>
      ))}
    </div>
  );
}

function DiagnosticsList({ diagnostics }: { diagnostics: Diagnostic[] }) {
  if (diagnostics.length === 0) return null;
  return (
    <ul className="max-h-36 divide-y divide-zinc-100 overflow-y-auto border-t border-zinc-200 bg-white text-xs" aria-label="Problemas encontrados">
      {diagnostics.map((d, i) => (
        <li key={`${d.line}-${d.column}-${i}`} className="flex gap-2 px-4 py-1.5">
          {d.severity === 'error' ? (
            <AlertCircle className="mt-0.5 size-3.5 shrink-0 text-red-600" aria-label="Error" />
          ) : (
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-amber-600" aria-label="Aviso" />
          )}
          <span className="shrink-0 font-mono text-zinc-500">
            {d.line}:{d.column}
          </span>
          <span className="text-zinc-800">{d.message}</span>
          <span className="ml-auto shrink-0 text-zinc-400">{d.source}</span>
        </li>
      ))}
    </ul>
  );
}

/** Editor de un archivo: validación en vivo (en seco) y guardado validado con control de cambios. */
function FileEditor({ selection, onSaved, onDirtyChange }: { selection: Selection; onSaved: (s: Selection) => void; onDirtyChange: (dirty: boolean) => void }) {
  const queryClient = useQueryClient();
  const invalidateStudio = useInvalidateStudio();
  const toast = useToast();
  const studio = useStudio();
  // El sitio en el que se abrió: la API rechaza el guardado si ya no es el activo.
  const [site, setSite] = useState(studio.data?.activeSite.slug);
  useEffect(() => {
    if (!site && studio.data) setSite(studio.data.activeSite.slug);
  }, [site, studio.data]);
  const params = { root: selection.root, path: selection.path };
  const file = useGetFile(params, {
    query: { queryKey: getGetFileQueryKey(params), enabled: !selection.isNew, staleTime: Infinity },
  });

  const [draft, setDraft] = useState<string | null>(selection.isNew ? '' : null);
  const [diagnostics, setDiagnostics] = useState<Diagnostic[]>([]);
  const [conflict, setConflict] = useState(false);
  const baseContent = file.data?.content ?? '';
  const content = draft ?? baseContent;
  const dirty = selection.isNew || (draft !== null && draft !== baseContent);
  const language = file.data?.language ?? languageFromPath(selection.path);

  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);

  const validate = useValidateFile();
  const validateRef = useRef(validate.mutate);
  validateRef.current = validate.mutate;

  // Validación en vivo: 600 ms después de dejar de escribir (también al abrir).
  useEffect(() => {
    if (!selection.isNew && !file.data) return;
    const handle = setTimeout(() => {
      validateRef.current(
        { data: { root: selection.root, path: selection.path, content } },
        { onSuccess: (result) => setDiagnostics(result.diagnostics) },
      );
    }, 600);
    return () => clearTimeout(handle);
  }, [content, selection.root, selection.path, selection.isNew, file.data]);

  const save = useSaveFile({
    mutation: {
      onSuccess: (result) => {
        queryClient.setQueryData(getGetFileQueryKey(params), {
          root: selection.root,
          path: selection.path,
          content,
          sizeBytes: result.sizeBytes,
          sha256: result.sha256,
          language,
          editable: true,
        });
        setDraft(null);
        setDiagnostics(result.diagnostics);
        toast.success('Archivo guardado', `${selection.root === 'theme' ? 'Tema' : 'Plugin'} · ${selection.path}`);
        void queryClient.invalidateQueries({ queryKey: getListFilesQueryKey() });
        void invalidateStudio();
        if (selection.isNew) onSaved({ root: selection.root, path: selection.path });
      },
      onError: (error) => {
        const fromServer = errorDiagnostics(error);
        if (fromServer.length > 0) setDiagnostics(fromServer);
        if (isApiError(error, 'FILE_CHANGED')) setConflict(true);
        toast.error('No se guardó el archivo', errorMessage(error));
      },
    },
  });

  const doSave = useCallback(() => {
    if (!dirty || save.isPending) return;
    save.mutate({
      data: {
        root: selection.root,
        path: selection.path,
        content,
        expectedSha256: selection.isNew ? null : (file.data?.sha256 ?? null),
        ...(site ? { site } : {}),
      },
    });
  }, [dirty, save, selection, content, file.data?.sha256, site]);

  const reload = async () => {
    setConflict(false);
    setDraft(null);
    await file.refetch();
  };

  if (!selection.isNew && file.isLoading) return <div className="p-6"><Spinner label="Abriendo archivo…" /></div>;
  if (!selection.isNew && file.error) {
    return (
      <div className="p-6">
        <Alert title="No se puede abrir este archivo">{errorMessage(file.error)}</Alert>
      </div>
    );
  }

  const errors = diagnostics.filter((d) => d.severity === 'error').length;
  const warnings = diagnostics.length - errors;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-3 border-b border-zinc-200 bg-white px-4 py-2.5">
        <div className="min-w-0 flex-1">
          <p className="truncate font-mono text-[13px] text-zinc-800">
            <span className="text-zinc-400">{selection.root === 'theme' ? `${studio.data?.theme.slug ?? 'tema'}/` : 'studio-blocks/'}</span>
            {selection.path}
          </p>
          <p className="text-[11px] text-zinc-500">
            {selection.isNew ? 'Archivo nuevo' : formatBytes(file.data?.sizeBytes ?? 0)} · {language.toUpperCase()}
            {dirty && <span className="ml-1 font-medium text-amber-700">· sin guardar</span>}
          </p>
        </div>
        <span className="flex items-center gap-1.5 text-xs" aria-live="polite">
          {validate.isPending ? (
            <><Loader2 className="size-3.5 animate-spin text-zinc-400" aria-hidden /> Validando…</>
          ) : errors > 0 ? (
            <Badge tone="danger">{errors} error(es)</Badge>
          ) : (
            <><CheckCircle2 className="size-3.5 text-emerald-600" aria-hidden /> Sin errores</>
          )}
          {warnings > 0 && <Badge tone="warning">{warnings} aviso(s)</Badge>}
        </span>
        {dirty && !selection.isNew && (
          <Button size="sm" variant="ghost" icon={<RotateCcw className="size-3.5" />} onClick={() => setDraft(null)}>
            Descartar
          </Button>
        )}
        <Button size="sm" variant="primary" icon={<Save className="size-3.5" />} loading={save.isPending} disabled={!dirty || errors > 0} onClick={doSave} title="Guardar (Ctrl+S)">
          Guardar
        </Button>
      </div>
      {conflict && (
        <Alert tone="warning" className="m-3" title="El archivo cambió en disco">
          Otra herramienta (o el agente) lo modificó después de abrirlo.{' '}
          <button type="button" className="font-medium underline" onClick={() => void reload()}>
            Recargar y descartar mis cambios
          </button>
        </Alert>
      )}
      <div className="min-h-0 flex-1 overflow-hidden bg-white">
        <CodeEditor value={content} language={language} diagnostics={diagnostics} onChange={setDraft} onSave={doSave} />
      </div>
      <DiagnosticsList diagnostics={diagnostics} />
    </div>
  );
}

function NewFileDialog({ open, onOpenChange, onCreate }: { open: boolean; onOpenChange: (o: boolean) => void; onCreate: (s: Selection) => void }) {
  const [root, setRoot] = useState<SourceRoot>('theme');
  const [path, setPath] = useState('patterns/');
  const valid = /^(?!\/)(?!.*(^|\/)\.)[A-Za-z0-9._\-/]+$/.test(path) && EDITABLE.test(path) && !path.includes('..');
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-zinc-950/40" />
        <Dialog.Content className="fixed top-1/2 left-1/2 z-50 w-[min(92vw,26rem)] -translate-x-1/2 -translate-y-1/2 rounded-xl bg-white p-6 shadow-xl">
          <Dialog.Title className="text-base font-semibold">Nuevo archivo</Dialog.Title>
          <Dialog.Description className="mt-1 text-sm text-zinc-500">
            Se crea al guardar, después de validarlo. La carpeta debe existir.
          </Dialog.Description>
          <form
            className="mt-4 space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (!valid) return;
              onCreate({ root, path, isNew: true });
              onOpenChange(false);
            }}
          >
            <Field label="Ubicación">
              <div className="flex gap-2">
                {(['theme', 'plugin'] as const).map((r) => (
                  <Button key={r} size="sm" variant={root === r ? 'primary' : 'secondary'} onClick={() => setRoot(r)}>
                    {r === 'theme' ? 'Tema' : 'Plugin'}
                  </Button>
                ))}
              </div>
            </Field>
            <Field label="Ruta" hint="Por ejemplo patterns/hero.php" error={path && !valid ? 'Ruta o extensión no permitida' : undefined}>
              <Input value={path} onChange={(e) => setPath(e.target.value)} className="font-mono" autoFocus />
            </Field>
            <div className="flex justify-end gap-2">
              <Dialog.Close asChild>
                <Button>Cancelar</Button>
              </Dialog.Close>
              <Button type="submit" variant="primary" disabled={!valid}>
                Crear
              </Button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function FilesPage() {
  const files = useListFiles();
  const query = new URLSearchParams(useSearch());
  const [selected, setSelected] = useState<Selection | null>(() => {
    const root = query.get('root');
    const path = query.get('path');
    return (root === 'theme' || root === 'plugin') && path ? { root, path } : null;
  });
  const [dirty, setDirty] = useState(false);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const select = useCallback(
    (next: Selection) => {
      if (dirty && !window.confirm('Hay cambios sin guardar. ¿Descartarlos y abrir otro archivo?')) return;
      setDirty(false);
      setSelected(next);
    },
    [dirty],
  );

  const trees = useMemo(() => files.data?.trees ?? [], [files.data]);

  return (
    <>
      <PageHeader
        title="Código fuente"
        description="Edita el tema y el plugin. Cada cambio se valida en vivo (sintaxis PHP, JSON, theme.json, marcado de bloques y JS) y solo se guarda si no hay errores."
        actions={
          <Button icon={<FilePlus2 className="size-4" />} onClick={() => setCreating(true)}>
            Nuevo archivo
          </Button>
        }
      />
      <div className="grid h-[calc(100vh-13rem)] min-h-[28rem] grid-cols-1 overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-sm md:grid-cols-[16rem_1fr]">
        <div className="overflow-y-auto border-b border-zinc-200 bg-zinc-50/60 p-2 md:border-r md:border-b-0">
          {files.isLoading ? (
            <div className="p-3"><Spinner /></div>
          ) : files.error ? (
            <Alert className="m-2">{errorMessage(files.error)}</Alert>
          ) : (
            <FileTreePanel trees={trees} selected={selected} onSelect={select} />
          )}
        </div>
        <div className="min-h-0 min-w-0">
          {selected ? (
            <FileEditor
              key={`${selected.root}:${selected.path}:${selected.isNew ? 'new' : 'file'}`}
              selection={selected}
              onDirtyChange={setDirty}
              onSaved={(s) => {
                setDirty(false);
                setSelected(s);
              }}
            />
          ) : (
            <div className="grid h-full place-items-center p-6 text-center">
              <div>
                <FileCode2 className="mx-auto size-8 text-zinc-300" aria-hidden />
                <p className="mt-2 text-sm text-zinc-500">Elige un archivo del tema o del plugin para verlo y editarlo.</p>
                <p className="mt-1 text-xs text-zinc-400">Atajo: Ctrl+S para guardar.</p>
              </div>
            </div>
          )}
        </div>
      </div>
      <NewFileDialog open={creating} onOpenChange={setCreating} onCreate={select} />
    </>
  );
}

