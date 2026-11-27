<?php
/**
 * Title: Página no encontrada
 * Slug: studio-theme/hidden-404
 * Inserter: no
 * Description: Contenido de la plantilla 404.
 *
 * @package StudioTheme
 */

defined( 'ABSPATH' ) || exit;
?>
<!-- wp:group {"style":{"spacing":{"padding":{"top":"var:preset|spacing|80","bottom":"var:preset|spacing|80"}}},"layout":{"type":"constrained"}} -->
<div class="wp-block-group" style="padding-top:var(--wp--preset--spacing--80);padding-bottom:var(--wp--preset--spacing--80)"><!-- wp:heading {"level":1} -->
<h1 class="wp-block-heading"><?php esc_html_e( 'No encontramos esta página', 'studio-theme' ); ?></h1>
<!-- /wp:heading -->

<!-- wp:paragraph {"textColor":"contrast-2"} -->
<p class="has-contrast-2-color has-text-color"><?php esc_html_e( 'Puede que se haya movido o que el enlace no sea correcto. Prueba a buscar lo que necesitas.', 'studio-theme' ); ?></p>
<!-- /wp:paragraph -->

<!-- wp:pattern {"slug":"studio-theme/hidden-search"} /--></div>
<!-- /wp:group -->
