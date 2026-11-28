---
name: wp-fse-block-theme
description: Úsala al modificar sites/<slug>/theme, la plantilla wordpress/themes/studio-theme o wordpress/plugins/studio-blocks (plantillas, partes, patrones, theme.json, bloques).
---

# Tema de bloques FSE y Studio Blocks

- Plantillas (`templates/`), partes (`parts/`) y patrones (`patterns/`) usan comentarios de bloque Gutenberg válidos y balanceados (`<!-- wp:group {...} -->` … `<!-- /wp:group -->`), con JSON de atributos válido.
- Colores, tipografía y espaciados salen de `theme.json` (`var(--wp--preset--color--accent)`, `--wp--preset--spacing--*`, `--wp--preset--font-size--*`). Nada de valores sueltos si existe un preset; nada de fuentes ni imágenes externas.
- Patrones PHP: cabecera `Title`, `Slug` (`studio-theme/...`), `Categories`; textos con `esc_html_e()` / `esc_attr_e()` y text domain `studio-theme`.
- PHP: escapa toda salida (`esc_html`, `esc_attr`, `esc_url`, `wp_kses_post`), restablece globales (`wp_reset_postdata()`), prefijos propios, `defined('ABSPATH') || exit;`.
- Bloques: `block.json` (apiVersion 3) como fuente; `editor.js` sin compilación por defecto (`wp.blocks`, `wp.element`, `wp.blockEditor`, `wp.components`, `wp.serverSideRender`, `wp.i18n`). El pipeline `@wordpress/scripts` es opcional y su salida `build/` no se versiona.
- La lógica que no debe depender del tema va en `studio-blocks`, no en `functions.php`.
- Compatibilidad: WordPress 6.6+, PHP 7.4+.
- Al terminar: `pnpm wp:check`.
