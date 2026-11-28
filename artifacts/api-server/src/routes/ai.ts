import { Router } from 'express';
import {
  CancelAiRunParams,
  CreateAiThreadBody,
  GetAiRunDiffParams,
  GetAiRunDiffQueryParams,
  GetAiRunParams,
  GetAiRunQueryParams,
  GetAiThreadParams,
  SendAiMessageBody,
  SendAiMessageParams,
  UndoAiRunParams,
} from '@workspace/api-zod';

import type { AiManager } from '../ai/manager.js';

export function aiRouter(ai: AiManager): Router {
  const router = Router();

  router.get('/', (_req, res) => {
    res.json(ai.status());
  });

  router.get('/threads', (_req, res) => {
    res.json({ threads: ai.threads() });
  });

  router.post('/threads', (req, res) => {
    const { title } = CreateAiThreadBody.parse(req.body ?? {});
    res.status(201).json(ai.createThread(title));
  });

  router.get('/threads/:threadId', (req, res) => {
    const { threadId } = GetAiThreadParams.parse(req.params);
    res.json(ai.thread(threadId));
  });

  router.post('/threads/:threadId/messages', (req, res) => {
    const { threadId } = SendAiMessageParams.parse(req.params);
    const body = SendAiMessageBody.parse(req.body);
    res.status(202).json(ai.send(threadId, body));
  });

  router.get('/runs/:runId', (req, res) => {
    const { runId } = GetAiRunParams.parse(req.params);
    const { after } = GetAiRunQueryParams.parse(
      req.query.after === undefined ? {} : { after: Number(req.query.after) },
    );
    res.json(ai.run(runId, after));
  });

  router.get('/runs/:runId/diff', (req, res) => {
    const { runId } = GetAiRunDiffParams.parse(req.params);
    const { path } = GetAiRunDiffQueryParams.parse(req.query);
    res.json(ai.diff(runId, path));
  });

  router.post('/runs/:runId/cancel', (req, res) => {
    const { runId } = CancelAiRunParams.parse(req.params);
    res.status(202).json(ai.cancel(runId));
  });

  router.post('/runs/:runId/undo', async (req, res) => {
    const { runId } = UndoAiRunParams.parse(req.params);
    res.json(await ai.undo(runId));
  });

  return router;
}
