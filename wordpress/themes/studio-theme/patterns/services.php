<?php
/**
 * Title: Grid de servicios
 * Slug: studio-theme/services
 * Categories: studio-theme, services, columns
 * Keywords: servicios, características, columnas, tarjetas
 * Viewport Width: 1400
 * Description: Título, introducción y tres tarjetas de servicio.
 *
 * @package StudioTheme
 */

defined( 'ABSPATH' ) || exit;

$studio_theme_services = array(
	array(
		'title' => __( 'Estrategia', 'studio-theme' ),
		'text'  => __( 'Entendemos tu negocio y definimos objetivos medibles antes de diseñar nada.', 'studio-theme' ),
	),
	array(
		'title' => __( 'Diseño', 'studio-theme' ),
		'text'  => __( 'Interfaces claras, accesibles y coherentes con tu marca en cualquier pantalla.', 'studio-theme' ),
	),
	array(
		'title' => __( 'Desarrollo', 'studio-theme' ),
		'text'  => __( 'Sitios rápidos y fáciles de editar, construidos con bloques de WordPress.', 'studio-theme' ),
	),
);
?>
<!-- wp:group {"anchor":"servicios","align":"wide","style":{"spacing":{"padding":{"top":"var:preset|spacing|70","bottom":"var:preset|spacing|70"}}},"layout":{"type":"constrained","wideSize":"1200px"}} -->
<div id="servicios" class="wp-block-group alignwide" style="padding-top:var(--wp--preset--spacing--70);padding-bottom:var(--wp--preset--spacing--70)"><!-- wp:heading {"textAlign":"center"} -->
<h2 class="wp-block-heading has-text-align-center"><?php esc_html_e( 'Qué hacemos', 'studio-theme' ); ?></h2>
<!-- /wp:heading -->

<!-- wp:paragraph {"align":"center","textColor":"contrast-2"} -->
<p class="has-text-align-center has-contrast-2-color has-text-color"><?php esc_html_e( 'Tres áreas de trabajo, un solo equipo responsable del resultado.', 'studio-theme' ); ?></p>
<!-- /wp:paragraph -->

<!-- wp:columns {"align":"wide","style":{"spacing":{"margin":{"top":"var:preset|spacing|60"}}}} -->
<div class="wp-block-columns alignwide" style="margin-top:var(--wp--preset--spacing--60)"><?php foreach ( $studio_theme_services as $studio_theme_service ) : ?><!-- wp:column -->
<div class="wp-block-column"><!-- wp:group {"className":"is-style-studio-card","style":{"spacing":{"padding":{"top":"var:preset|spacing|60","bottom":"var:preset|spacing|60","left":"var:preset|spacing|50","right":"var:preset|spacing|50"}},"dimensions":{"minHeight":"100%"}},"layout":{"type":"constrained"}} -->
<div class="wp-block-group is-style-studio-card" style="min-height:100%;padding-top:var(--wp--preset--spacing--60);padding-right:var(--wp--preset--spacing--50);padding-bottom:var(--wp--preset--spacing--60);padding-left:var(--wp--preset--spacing--50)"><!-- wp:heading {"level":3} -->
<h3 class="wp-block-heading"><?php echo esc_html( $studio_theme_service['title'] ); ?></h3>
<!-- /wp:heading -->

<!-- wp:paragraph {"textColor":"contrast-2"} -->
<p class="has-contrast-2-color has-text-color"><?php echo esc_html( $studio_theme_service['text'] ); ?></p>
<!-- /wp:paragraph --></div>
<!-- /wp:group --></div>
<!-- /wp:column --><?php endforeach; ?></div>
<!-- /wp:columns --></div>
<!-- /wp:group -->
