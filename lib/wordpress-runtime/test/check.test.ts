import { afterAll, describe, expect, it } from 'vitest';

import { maskPhp, validateBlockMarkup } from '../src/check/block-markup.js';
import { parseJson, validateThemeJson } from '../src/check/json.js';
import { PhpLinter } from '../src/check/php-linter.js';
import { validateSource, validateStaticSource } from '../src/check/validate-source.js';
import { findProjectRoot } from '../src/paths.js';

describe('validateBlockMarkup', () => {
  it('acepta marcado balanceado, autocierres y atributos JSON', () => {
    const html = [
      '<!-- wp:group {"layout":{"type":"constrained"}} -->',
      '<div class="wp-block-group"><!-- wp:site-title /--></div>',
      '<!-- /wp:group -->',
      '<!-- wp:studio/latest-posts {"postsToShow":3} /-->',
    ].join('\n');
    expect(validateBlockMarkup(html)).toEqual([]);
  });

  it('detecta bloques sin cerrar, cierres cruzados y JSON inválido', () => {
    const html = [
      '<!-- wp:group -->',
      '<!-- wp:columns -->',
      '<!-- /wp:group -->',
      '<!-- wp:paragraph {"a":} -->',
    ].join('\n');
    const messages = validateBlockMarkup(html).map((d) => `${d.line}: ${d.message}`);
    expect(messages.some((m) => m.startsWith('3:') && m.includes('core/columns'))).toBe(true);
    expect(messages.some((m) => m.includes('no se cierra'))).toBe(true);
  });

  it('detecta comentarios de bloque mal formados', () => {
    const diagnostics = validateBlockMarkup('<!--wp:paragraph-->');
    expect(diagnostics[0]?.message).toMatch(/mal formado/);
  });

  it('enmascara PHP sin mover líneas', () => {
    const masked = maskPhp('<!-- wp:heading -->\n<h2><?php echo esc_html( "Hola" ); ?></h2>\n<!-- /wp:heading -->');
    expect(masked.split('\n')).toHaveLength(3);
    expect(validateBlockMarkup(masked)).toEqual([]);
  });
});

describe('JSON y theme.json', () => {
  it('ubica los errores de sintaxis JSON', () => {
    const { diagnostics } = parseJson('{\n  "version": 3,\n  "settings": }\n');
    expect(diagnostics[0]?.severity).toBe('error');
    expect(diagnostics[0]?.line).toBe(3);
  });

  it('exige versión 3 y paleta válida', () => {
    const messages = validateThemeJson({
      version: 2,
      settings: { color: { palette: [{ slug: 'Acento', color: 'azul', name: 'x' }] } },
    }).map((d) => d.message);
    expect(messages.join('\n')).toMatch(/version/);
    expect(messages.join('\n')).toMatch(/slug/);
    expect(messages.join('\n')).toMatch(/color no es un color/);
  });

  it('marca mysqli fuera del importador y avisa de imagick', () => {
    const src = '<?php\n$m = new mysqli();\n$i = new Imagick();\n';
    const diagnostics = validateStaticSource('wordpress/plugins/x/x.php', src);
    expect(diagnostics.find((d) => d.severity === 'error')?.line).toBe(2);
    expect(diagnostics.find((d) => d.severity === 'warning')?.message).toMatch(/imagick/);
  });

  it('detecta errores de sintaxis JavaScript sin ejecutar el código', () => {
    const diagnostics = validateStaticSource('wordpress/plugins/x/editor.js', 'const a = ;\nprocess.exit(9);');
    expect(diagnostics[0]?.source).toBe('js');
    expect(diagnostics[0]?.line).toBe(1);
  });
});

describe('PhpLinter (PHP.wasm, sin WordPress)', () => {
  const linter = new PhpLinter(findProjectRoot());
  afterAll(() => linter.dispose());

  it('acepta PHP válido', async () => {
    expect(await linter.lintSource('<?php\nfunction ok(): int { return 1; }\n')).toEqual([]);
  });

  it('devuelve la línea del error de sintaxis sin ejecutar el código', async () => {
    const [diagnostic] = await linter.lintSource('<?php\nfile_put_contents("/tmp/x", "1");\nif ( {\n');
    expect(diagnostic?.source).toBe('php');
    expect(diagnostic?.line).toBe(3);
  });

  it('combina sintaxis PHP y marcado de bloques en patrones', async () => {
    const diagnostics = await validateSource(
      'wordpress/themes/studio-theme/patterns/hero.php',
      '<?php\n/**\n * Title: Hero\n */\n?>\n<!-- wp:group -->\n<div></div>\n',
      linter,
    );
    expect(diagnostics.map((d) => d.source)).toContain('block-markup');
  });
});
