import { describe, expect, it } from 'vitest';

import { BlueprintError, DEFAULT_BLUEPRINT, parseBlueprint } from '../src/blueprint.js';

const base = {
  version: 1,
  plugins: ['studio-blocks'],
  pages: [
    { slug: 'inicio', title: 'Inicio', patterns: ['studio-theme/hero'] },
    { slug: 'blog', title: 'Blog' },
  ],
  reading: { showOnFront: 'page', pageOnFront: 'inicio', pageForPosts: 'blog', postsPerPage: 6 },
};

describe('parseBlueprint', () => {
  it('acepta un blueprint coherente y aplica valores por defecto', () => {
    const blueprint = parseBlueprint(base);
    expect(blueprint.permalinkStructure).toBe('/%postname%/');
    expect(parseBlueprint(DEFAULT_BLUEPRINT)).toEqual(DEFAULT_BLUEPRINT);
  });

  it('rechaza una portada que no está en pages', () => {
    expect(() =>
      parseBlueprint({ ...base, reading: { ...base.reading, pageOnFront: 'otra' } }),
    ).toThrow(BlueprintError);
  });

  it('rechaza slugs de plugin y patrón inválidos', () => {
    expect(() => parseBlueprint({ ...base, plugins: ['../evil'] })).toThrow(BlueprintError);
    expect(() =>
      parseBlueprint({ ...base, pages: [{ slug: 'inicio', title: 'Inicio', patterns: ['<script>'] }] }),
    ).toThrow(/patrón/);
  });

  it('rechaza páginas duplicadas', () => {
    expect(() =>
      parseBlueprint({ ...base, pages: [base.pages[0], base.pages[0]], reading: { showOnFront: 'posts', postsPerPage: 5 } }),
    ).toThrow(/duplicada/);
  });
});
