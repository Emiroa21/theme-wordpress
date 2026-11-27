import fs from 'node:fs';
import { UpdateBlueprintBody } from '@workspace/api-zod';
import type { z } from 'zod';

/** Preset de inicialización (wordpress/studio.blueprint.json), validado con el contrato. */
export type StudioBlueprint = z.infer<typeof UpdateBlueprintBody>;

const PATTERN_SLUG = /^[a-z0-9-]+\/[a-z0-9-]+$/;

export const DEFAULT_BLUEPRINT: StudioBlueprint = {
  version: 1,
  plugins: [],
  pages: [],
  reading: { showOnFront: 'posts', postsPerPage: 10 },
  permalinkStructure: '/%postname%/',
};

export class BlueprintError extends Error {
  constructor(message: string) {
    super(`studio.blueprint.json: ${message}`);
    this.name = 'BlueprintError';
  }
}

/** Valida forma (Zod del contrato) y coherencia entre campos. */
export function parseBlueprint(input: unknown): StudioBlueprint {
  const parsed = UpdateBlueprintBody.safeParse(input);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || '(raíz)'}: ${issue.message}`)
      .join('; ');
    throw new BlueprintError(issues);
  }
  const blueprint = parsed.data;
  const slugs = new Set<string>();
  for (const page of blueprint.pages) {
    if (slugs.has(page.slug)) throw new BlueprintError(`página duplicada «${page.slug}»`);
    slugs.add(page.slug);
    for (const pattern of page.patterns ?? []) {
      if (!PATTERN_SLUG.test(pattern)) {
        throw new BlueprintError(`slug de patrón inválido «${pattern}» (usa tema/patron)`);
      }
    }
  }
  const { reading } = blueprint;
  if (reading.showOnFront === 'page') {
    if (!reading.pageOnFront) throw new BlueprintError('reading.pageOnFront es obligatorio si showOnFront = page');
    if (!slugs.has(reading.pageOnFront)) {
      throw new BlueprintError(`reading.pageOnFront «${reading.pageOnFront}» no está en pages`);
    }
  }
  if (reading.pageForPosts && !slugs.has(reading.pageForPosts)) {
    throw new BlueprintError(`reading.pageForPosts «${reading.pageForPosts}» no está en pages`);
  }
  return blueprint;
}

export function loadBlueprint(file: string): StudioBlueprint {
  if (!fs.existsSync(file)) return DEFAULT_BLUEPRINT;
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    throw new BlueprintError(`JSON inválido (${(error as Error).message})`);
  }
  return parseBlueprint(raw);
}
