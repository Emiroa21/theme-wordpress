<?php
/**
 * Title: Preguntas frecuentes
 * Slug: studio-theme/faq
 * Categories: studio-theme, text
 * Keywords: faq, preguntas, dudas, ayuda, acordeón
 * Viewport Width: 1000
 * Description: Título y preguntas desplegables con el bloque Detalles (accesible y sin JavaScript).
 *
 * @package StudioTheme
 */

defined( 'ABSPATH' ) || exit;

$studio_theme_faqs = array(
	array(
		'q' => __( '¿Cuánto tarda un proyecto?', 'studio-theme' ),
		'a' => __( 'Un sitio sencillo suele estar listo en dos o tres semanas desde que tenemos los contenidos.', 'studio-theme' ),
	),
	array(
		'q' => __( '¿Podré editar el contenido yo mismo?', 'studio-theme' ),
		'a' => __( 'Sí. Todo se construye con bloques de WordPress y te enseñamos a usarlos.', 'studio-theme' ),
	),
	array(
		'q' => __( '¿Qué pasa después del lanzamiento?', 'studio-theme' ),
		'a' => __( 'Incluimos un mes de soporte y podemos acordar un plan de mantenimiento.', 'studio-theme' ),
	),
	array(
		'q' => __( '¿Trabajáis con mi hosting actual?', 'studio-theme' ),
		'a' => __( 'Normalmente sí: solo necesitamos WordPress 6.6 o superior y PHP 7.4 o superior.', 'studio-theme' ),
	),
);
?>
<!-- wp:group {"style":{"spacing":{"padding":{"top":"var:preset|spacing|70","bottom":"var:preset|spacing|70"}}},"layout":{"type":"constrained"}} -->
<div class="wp-block-group" style="padding-top:var(--wp--preset--spacing--70);padding-bottom:var(--wp--preset--spacing--70)"><!-- wp:heading {"textAlign":"center"} -->
<h2 class="wp-block-heading has-text-align-center"><?php esc_html_e( 'Preguntas frecuentes', 'studio-theme' ); ?></h2>
<!-- /wp:heading --><?php foreach ( $studio_theme_faqs as $studio_theme_faq ) : ?>

<!-- wp:details -->
<details class="wp-block-details"><summary><?php echo esc_html( $studio_theme_faq['q'] ); ?></summary><!-- wp:paragraph -->
<p><?php echo esc_html( $studio_theme_faq['a'] ); ?></p>
<!-- /wp:paragraph --></details>
<!-- /wp:details --><?php endforeach; ?></div>
<!-- /wp:group -->
