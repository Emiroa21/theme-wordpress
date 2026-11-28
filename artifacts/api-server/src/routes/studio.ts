import fs from 'node:fs';
import { Router } from 'express';
import {
  CreateExportBody,
  DeleteExportParams,
  DownloadExportParams,
  GetFileQueryParams,
  ListFilesQueryParams,
  SaveFileBody,
  StudioLoginQueryParams,
  UpdateBlueprintBody,
  UpdateExportLimitsBody,
  UpdateExportRetentionBody,
  UpdateSettingsBody,
  ValidateFileBody,
} from '@workspace/api-zod';
import {
  loadBlueprint,
  parseBlueprint,
  type PhpLinter,
  type SerialQueue,
  writeFileAtomic,
} from '@workspace/wordpress-runtime';

import { HttpError } from '../errors.js';
import { pluginInfo, themeInfo } from '../services/packages-info.js';
import { readSettings, saveSettings } from '../services/settings.js';
import type { SiteManager } from '../services/sites.js';
import {
  listSourceTrees,
  readSourceFile,
  saveSourceFile,
  validateSourceFile,
} from '../services/source-files.js';
import { syncTheme } from '../services/theme-sync.js';
import type { PreviewInfo, StudioState } from '../services/types.js';

export interface StudioRouterDeps {
  /** Todas las rutas actúan sobre el sitio activo. */
  sites: SiteManager;
  linter: PhpLinter;
  /** Sección exclusiva para todas las operaciones de escritura del estudio. */
  writes: SerialQueue;
}

const VIEWPORTS: PreviewInfo['viewports'] = [
  { id: 'desktop', label: 'Escritorio', width: 1440, height: 900 },
  { id: 'tablet', label: 'Tableta', width: 834, height: 1112 },
  { id: 'mobile', label: 'Móvil', width: 390, height: 844 },
];

const CONTENT_TYPES = { zip: 'application/zip', sql: 'application/sql' } as const;

export function studioRouter(deps: StudioRouterDeps): Router {
  const { sites, linter, writes } = deps;
  const router = Router();
  const current = () => sites.current();

  router.get('/', (_req, res) => {
    const { paths, runtime, store, storage, exports } = current();
    const state = store.get();
    const body: StudioState = {
      activeSite: sites.get(paths.siteSlug),
      settings: readSettings(paths),
      runtime: runtime.getStatus(),
      theme: themeInfo(paths),
      plugin: pluginInfo(paths),
      exports: exports.list(),
      retention: state.retention,
      storage: storage.info(),
      activity: state.activity,
    };
    res.json(body);
  });

  router.get('/login', async (req, res) => {
    const { redirect } = StudioLoginQueryParams.parse(req.query);
    const { runtime } = current();
    const result = await runtime.runScript('login');
    const cookies = result.cookies as { name: string; value: string; path: string }[];
    const expires = new Date(Number(result.expires) * 1000);
    for (const cookie of cookies) {
      res.cookie(cookie.name, cookie.value, {
        path: cookie.path,
        httpOnly: true,
        sameSite: 'lax',
        secure: Boolean(result.secure),
        expires,
      });
    }
    const target = redirect === 'site-editor' ? 'site-editor.php' : '';
    res.redirect(302, `${runtime.siteUrl}/wp-admin/${target}`);
  });

  router.get('/files', (req, res) => {
    const { root } = ListFilesQueryParams.parse(req.query);
    res.json(listSourceTrees(current().paths, root));
  });

  router.get('/file', (req, res) => {
    const { root, path } = GetFileQueryParams.parse(req.query);
    res.json(readSourceFile(current().paths, root, path));
  });

  router.post('/file/validate', async (req, res) => {
    const body = ValidateFileBody.parse(req.body);
    res.json(await validateSourceFile(current().paths, linter, body.root, body.path, body.content));
  });

  router.put('/file', async (req, res) => {
    const body = SaveFileBody.parse(req.body);
    const result = await writes.run('save file', async () => {
      const { paths, store } = current();
      if (body.site && body.site !== paths.siteSlug) {
        throw new HttpError(409, 'SITE_CHANGED', 'El sitio activo cambió desde que abriste el archivo; no se guardó.');
      }
      const saved = await saveSourceFile(paths, linter, body);
      store.addActivity('file', `Archivo guardado (${body.root}/${body.path})`);
      return saved;
    });
    res.json(result);
  });

  router.put('/settings', async (req, res) => {
    const body = UpdateSettingsBody.parse(req.body);
    const saved = await writes.run('settings', async () => {
      const { paths, store } = current();
      const result = saveSettings(paths, body);
      store.addActivity('settings', 'Marca actualizada');
      return result;
    });
    res.json(saved);
  });

  router.post('/sync', async (_req, res) => {
    const result = await writes.run('sync', async () => {
      const { paths, runtime, store } = current();
      const synced = await syncTheme(runtime, paths);
      store.addActivity('sync', 'Tema sincronizado');
      return synced;
    });
    res.json(result);
  });

  router.post('/export', async (req, res) => {
    const body = CreateExportBody.parse(req.body);
    const record = await writes.run(`export ${body.type}`, () =>
      current().exports.create(body.type, body.sqlTarget ?? 'mysql84'),
    );
    res.status(201).json(record);
  });

  router.get('/download/:id', (req, res) => {
    const { id } = DownloadExportParams.parse(req.params);
    const { exports } = current();
    const { record, file } = exports.find(id);
    const release = exports.pin(id);
    res.on('close', release);
    const extension = record.storedName.endsWith('.sql') ? 'sql' : 'zip';
    res.setHeader('Content-Type', CONTENT_TYPES[extension]);
    res.setHeader('Content-Length', String(fs.statSync(file).size));
    res.setHeader('Cache-Control', 'no-store');
    res.attachment(record.fileName);
    const stream = fs.createReadStream(file);
    stream.on('error', (error) => res.destroy(error));
    stream.pipe(res);
  });

  router.delete('/exports/:id', async (req, res) => {
    const { id } = DeleteExportParams.parse(req.params);
    if ((req.body as { confirm?: unknown } | undefined)?.confirm !== true) {
      throw new HttpError(400, 'CONFIRMATION_REQUIRED', 'Confirma el borrado enviando { "confirm": true }.');
    }
    await writes.run('delete export', async () => current().exports.delete(id));
    res.status(204).end();
  });

  router.put('/export-limits', async (req, res) => {
    const limits = UpdateExportLimitsBody.parse(req.body);
    if (limits.perFileBytes > limits.totalBytes) {
      throw new HttpError(400, 'BAD_REQUEST', 'El límite por archivo no puede superar el límite total.');
    }
    const info = await writes.run('limits', async () => {
      const { store, storage } = current();
      store.update((draft) => {
        draft.limits = limits;
      });
      store.addActivity('export', 'Límites de espacio actualizados');
      return storage.info();
    });
    res.json(info);
  });

  router.put('/export-retention', async (req, res) => {
    const retention = UpdateExportRetentionBody.parse(req.body);
    await writes.run('retention', async () => {
      const { store } = current();
      store.update((draft) => {
        draft.retention = { days: retention.days ?? null };
      });
      store.addActivity(
        'export',
        retention.days === null ? 'Retención desactivada' : `Retención: ${retention.days} días`,
      );
    });
    res.json({ days: retention.days ?? null });
  });

  router.get('/preview', (_req, res) => {
    const { paths, runtime } = current();
    let blueprintPages: PreviewInfo['pages'] = [];
    try {
      const blueprint = loadBlueprint(paths.blueprintFile);
      blueprintPages = blueprint.pages
        .filter((page) => !(blueprint.reading.showOnFront === 'page' && blueprint.reading.pageOnFront === page.slug))
        .map((page) => ({ label: page.title, path: `/${page.slug}/` }));
    } catch {
      // un blueprint inválido no impide la vista previa
    }
    const body: PreviewInfo = {
      siteUrl: '/api/wordpress/',
      runtime: runtime.getStatus(),
      viewports: VIEWPORTS,
      pages: [{ label: 'Inicio', path: '/' }, ...blueprintPages],
    };
    res.json(body);
  });

  router.get('/blueprint', (_req, res) => {
    res.json(loadBlueprint(current().paths.blueprintFile));
  });

  router.put('/blueprint', async (req, res) => {
    const blueprint = parseBlueprint(UpdateBlueprintBody.parse(req.body));
    await writes.run('blueprint', async () => {
      const { paths, store } = current();
      writeFileAtomic(paths.blueprintFile, `${JSON.stringify(blueprint, null, 2)}\n`);
      store.addActivity('blueprint', 'Blueprint actualizado (se aplica en la próxima instalación limpia)');
    });
    res.json(blueprint);
  });

  return router;
}
