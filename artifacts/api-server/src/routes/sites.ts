import { Router } from 'express';
import {
  ActivateSiteParams,
  CreateSiteBody,
  DeleteSiteParams,
  GetSiteParams,
  UpdateSiteBody,
  UpdateSiteParams,
} from '@workspace/api-zod';
import type { SerialQueue } from '@workspace/wordpress-runtime';

import { HttpError } from '../errors.js';
import type { SiteManager } from '../services/sites.js';

export function sitesRouter(deps: { sites: SiteManager; writes: SerialQueue }): Router {
  const { sites, writes } = deps;
  const router = Router();

  router.get('/', (_req, res) => {
    res.json({ sites: sites.list() });
  });

  router.post('/', async (req, res) => {
    const body = CreateSiteBody.parse(req.body);
    const site = await writes.run('create site', async () => sites.create(body));
    sites.current().store.addActivity('site', `Sitio creado (${site.name})`);
    res.status(201).json(site);
  });

  router.get('/:slug', (req, res) => {
    const { slug } = GetSiteParams.parse(req.params);
    res.json(sites.get(slug));
  });

  router.patch('/:slug', async (req, res) => {
    const { slug } = UpdateSiteParams.parse(req.params);
    const body = UpdateSiteBody.parse(req.body);
    res.json(await writes.run('update site', async () => sites.update(slug, body)));
  });

  router.delete('/:slug', async (req, res) => {
    const { slug } = DeleteSiteParams.parse(req.params);
    const body = (req.body ?? {}) as { confirm?: unknown; deleteSources?: unknown };
    if (body.confirm !== true) {
      throw new HttpError(400, 'CONFIRMATION_REQUIRED', 'Confirma el borrado enviando { "confirm": true }.');
    }
    await writes.run('delete site', () => sites.delete(slug, { deleteSources: body.deleteSources === true }));
    sites.current().store.addActivity('delete', `Sitio borrado (${slug})`);
    res.status(204).end();
  });

  router.post('/:slug/activate', async (req, res) => {
    const { slug } = ActivateSiteParams.parse(req.params);
    // En la cola: no se cambia de sitio a mitad de una escritura o exportación.
    const site = await writes.run('activate site', async () => sites.activate(slug));
    sites.current().store.addActivity('site', `Sitio activado (${site.name})`);
    res.status(202).json(site);
  });

  return router;
}
