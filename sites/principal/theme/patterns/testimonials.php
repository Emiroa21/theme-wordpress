<?php
/**
 * Title: Prueba social / testimonios
 * Slug: studio-theme/testimonials
 * Categories: studio-theme, testimonials
 * Keywords: testimonios, opiniones, clientes, citas, prueba social
 * Viewport Width: 1400
 * Description: Tres citas de clientes en tarjetas sobre fondo suave.
 *
 * @package StudioTheme
 */

defined( 'ABSPATH' ) || exit;

$studio_theme_quotes = array(
	array(
		'quote' => __( 'En dos semanas teníamos un sitio que nuestro equipo actualiza sin pedir ayuda.', 'studio-theme' ),
		'cite'  => __( 'Laura M., directora de marketing', 'studio-theme' ),
	),
	array(
		'quote' => __( 'Las visitas desde móvil se duplicaron y el formulario por fin convierte.', 'studio-theme' ),
		'cite'  => __( 'Diego R., fundador', 'studio-theme' ),
	),
	array(
		'quote' => __( 'Claros con los plazos y con el presupuesto. Volveríamos a trabajar juntos.', 'studio-theme' ),
		'cite'  => __( 'Marta G., responsable de producto', 'studio-theme' ),
	),
);
?>
<!-- wp:group {"align":"full","style":{"spacing":{"padding":{"top":"var:preset|spacing|80","bottom":"var:preset|spacing|80"}}},"backgroundColor":"base-2","layout":{"type":"constrained"}} -->
<div class="wp-block-group alignfull has-base-2-background-color has-background" style="padding-top:var(--wp--preset--spacing--80);padding-bottom:var(--wp--preset--spacing--80)"><!-- wp:heading {"textAlign":"center"} -->
<h2 class="wp-block-heading has-text-align-center"><?php esc_html_e( 'Lo que dicen nuestros clientes', 'studio-theme' ); ?></h2>
<!-- /wp:heading -->

<!-- wp:columns {"align":"wide","style":{"spacing":{"margin":{"top":"var:preset|spacing|60"}}}} -->
<div class="wp-block-columns alignwide" style="margin-top:var(--wp--preset--spacing--60)"><?php foreach ( $studio_theme_quotes as $studio_theme_quote ) : ?><!-- wp:column -->
<div class="wp-block-column"><!-- wp:group {"className":"is-style-studio-card","style":{"spacing":{"padding":{"top":"var:preset|spacing|50","bottom":"var:preset|spacing|50","left":"var:preset|spacing|50","right":"var:preset|spacing|50"}},"dimensions":{"minHeight":"100%"}},"layout":{"type":"constrained"}} -->
<div class="wp-block-group is-style-studio-card" style="min-height:100%;padding-top:var(--wp--preset--spacing--50);padding-right:var(--wp--preset--spacing--50);padding-bottom:var(--wp--preset--spacing--50);padding-left:var(--wp--preset--spacing--50)"><!-- wp:quote -->
<blockquote class="wp-block-quote"><!-- wp:paragraph -->
<p><?php echo esc_html( $studio_theme_quote['quote'] ); ?></p>
<!-- /wp:paragraph --><cite><?php echo esc_html( $studio_theme_quote['cite'] ); ?></cite></blockquote>
<!-- /wp:quote --></div>
<!-- /wp:group --></div>
<!-- /wp:column --><?php endforeach; ?></div>
<!-- /wp:columns --></div>
<!-- /wp:group -->
