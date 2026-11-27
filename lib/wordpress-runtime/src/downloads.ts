import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { resolveWordPressRelease } from '@wp-playground/wordpress';

import { ensurePrivateDir, writeFileAtomic } from './paths.js';

const SQLITE_PLUGIN_URL =
  'https://downloads.wordpress.org/plugin/sqlite-database-integration.latest-stable.zip';

interface CacheManifest {
  wordpress?: { version: string; file: string; sha1: string };
  sqlite?: { file: string; sha256: string };
}

export interface CachedFile {
  path: string;
  version?: string;
}

const manifestPath = (cacheDir: string): string => path.join(cacheDir, 'manifest.json');

function readManifest(cacheDir: string): CacheManifest {
  try {
    return JSON.parse(fs.readFileSync(manifestPath(cacheDir), 'utf8')) as CacheManifest;
  } catch {
    return {};
  }
}

function updateManifest(cacheDir: string, patch: CacheManifest): void {
  const next = { ...readManifest(cacheDir), ...patch };
  writeFileAtomic(manifestPath(cacheDir), `${JSON.stringify(next, null, 2)}\n`);
}

function hashFile(file: string, algorithm: 'sha1' | 'sha256'): string {
  return createHash(algorithm).update(fs.readFileSync(file)).digest('hex');
}

function assertZip(bytes: Uint8Array, label: string): void {
  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
  if (!isZip) throw new Error(`La descarga de ${label} no es un ZIP válido.`);
}

async function download(url: string, label: string): Promise<Uint8Array> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Descarga fallida de ${label} (HTTP ${response.status}).`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  assertZip(bytes, label);
  return bytes;
}

/**
 * Núcleo estable de WordPress en caché local. La primera vez necesita red; después
 * se reutiliza sin conexión. Verifica el SHA-1 publicado por wordpress.org.
 */
export async function ensureWordPressZip(
  cacheDir: string,
  versionQuery = 'latest',
): Promise<CachedFile> {
  ensurePrivateDir(cacheDir);
  const cached = readManifest(cacheDir).wordpress;
  if (cached) {
    const file = path.join(cacheDir, cached.file);
    if (fs.existsSync(file) && hashFile(file, 'sha1') === cached.sha1) {
      return { path: file, version: cached.version };
    }
  }

  const release = await resolveWordPressRelease(versionQuery);
  const version = String(release.version);
  const url = String(release.releaseUrl);
  const label = `WordPress ${version}`;

  const shaResponse = await fetch(`${url}.sha1`);
  if (!shaResponse.ok) throw new Error(`No se pudo obtener el SHA-1 de ${label}.`);
  const expectedSha1 = (await shaResponse.text()).trim().slice(0, 40).toLowerCase();

  const bytes = await download(url, label);
  const actualSha1 = createHash('sha1').update(bytes).digest('hex');
  if (actualSha1 !== expectedSha1) {
    throw new Error(`El SHA-1 de ${label} no coincide; descarga descartada.`);
  }

  const fileName = `wordpress-${version}.zip`;
  writeFileAtomic(path.join(cacheDir, fileName), bytes);
  updateManifest(cacheDir, { wordpress: { version, file: fileName, sha1: actualSha1 } });
  return { path: path.join(cacheDir, fileName), version };
}

/** Plugin oficial «SQLite Database Integration» (traduce MySQL → SQLite), en caché. */
export async function ensureSqliteIntegrationZip(cacheDir: string): Promise<CachedFile> {
  ensurePrivateDir(cacheDir);
  const cached = readManifest(cacheDir).sqlite;
  if (cached) {
    const file = path.join(cacheDir, cached.file);
    if (fs.existsSync(file) && hashFile(file, 'sha256') === cached.sha256) return { path: file };
  }
  const bytes = await download(SQLITE_PLUGIN_URL, 'SQLite Database Integration');
  const fileName = 'sqlite-database-integration.zip';
  writeFileAtomic(path.join(cacheDir, fileName), bytes);
  updateManifest(cacheDir, {
    sqlite: { file: fileName, sha256: createHash('sha256').update(bytes).digest('hex') },
  });
  return { path: path.join(cacheDir, fileName) };
}
