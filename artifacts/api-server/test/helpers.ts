import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pino } from 'pino';
import request from 'supertest';
import {
  findProjectRoot,
  type InternalScript,
  PhpLinter,
  type PHPRequest,
  type PHPResponse,
  resolveStudioPaths,
  type RuntimeStatus,
  type ScriptResult,
  type StudioPaths,
} from '@workspace/wordpress-runtime';

import { createApp, type StudioApp } from '../src/app.js';
import type { ServerConfig } from '../src/config.js';
import type { StudioRuntime } from '../src/services/types.js';

export const ORIGIN = 'http://localhost:8787';
export const HOST = 'localhost:8787';

const repoRoot = findProjectRoot();
/** Un solo linter PHP.wasm compartido por todas las pruebas del archivo. */
export const sharedLinter = new PhpLinter(repoRoot);

export type ScriptHandler = (args: Record<string, unknown>, paths: StudioPaths) => ScriptResult | Promise<ScriptResult>;

/** Doble del runtime de WordPress: sin PHP, con scripts simulados. */
export class FakeRuntime implements StudioRuntime {
  readonly siteUrl = `${ORIGIN}/api/wordpress`;
  status: RuntimeStatus = { state: 'ready', phpVersion: '8.3.0', wordpressVersion: '7.1.5' };
  scripts = new Map<InternalScript, ScriptHandler>();
  calls: { script: InternalScript; args: Record<string, unknown> }[] = [];
  requests: PHPRequest[] = [];
  respond: (req: PHPRequest) => Partial<PHPResponse> = () => ({
    httpStatusCode: 200,
    headers: { 'content-type': ['text/html'] },
    bytes: new TextEncoder().encode('<html>ok</html>'),
  });
  exclusiveCount = 0;

  constructor(readonly paths: StudioPaths) {}

  getStatus(): RuntimeStatus {
    return { ...this.status };
  }
  isReady(): boolean {
    return this.status.state === 'ready';
  }
  async request(req: PHPRequest): Promise<PHPResponse> {
    this.requests.push(req);
    return this.respond(req) as PHPResponse;
  }
  async runScript(script: InternalScript, args: Record<string, unknown> = {}): Promise<ScriptResult> {
    this.calls.push({ script, args });
    const handler = this.scripts.get(script);
    if (!handler) throw new Error(`script no simulado: ${script}`);
    return handler(args, this.paths);
  }
  async exclusive<T>(_label: string, task: () => Promise<T>): Promise<T> {
    this.exclusiveCount += 1;
    return task();
  }
}

export interface TestContext extends StudioApp {
  root: string;
  paths: StudioPaths;
  runtime: FakeRuntime;
  config: ServerConfig;
  api: {
    get(url: string): request.Test;
    post(url: string): request.Test;
    put(url: string): request.Test;
    delete(url: string): request.Test;
  };
  cleanup(): void;
}

/** Copia wordpress/ a un proyecto temporal y monta la app contra él. */
export function createTestContext(options: { nodeEnv?: string; diskFree?: number } = {}): TestContext {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-api-'));
  fs.writeFileSync(path.join(root, 'pnpm-workspace.yaml'), 'packages: []\n');
  fs.cpSync(path.join(repoRoot, 'wordpress'), path.join(root, 'wordpress'), { recursive: true });
  const paths = resolveStudioPaths(root);
  const runtime = new FakeRuntime(paths);
  const config: ServerConfig = {
    nodeEnv: options.nodeEnv ?? 'development',
    port: 8787,
    host: '127.0.0.1',
    publicOrigin: ORIGIN,
    allowedOrigins: [ORIGIN, 'http://127.0.0.1:8787'],
    allowedHosts: [HOST, '127.0.0.1:8787'],
    projectRoot: root,
  };
  const studio = createApp({
    config,
    runtime,
    paths,
    logger: pino({ level: 'silent' }),
    linter: sharedLinter,
    ...(options.diskFree !== undefined ? { diskFree: () => options.diskFree! } : {}),
  });
  const wrap = (test: request.Test) => test.set('Host', HOST).set('Origin', ORIGIN);
  const agent = request(studio.app);
  return {
    ...studio,
    root,
    paths,
    runtime,
    config,
    api: {
      get: (url) => wrap(agent.get(url)),
      post: (url) => wrap(agent.post(url)),
      put: (url) => wrap(agent.put(url)),
      delete: (url) => wrap(agent.delete(url)),
    },
    cleanup: () => fs.rmSync(root, { recursive: true, force: true }),
  };
}

export const read = (file: string): string => fs.readFileSync(file, 'utf8');
