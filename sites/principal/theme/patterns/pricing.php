<?php
/**
 * Title: Tabla de precios
 * Slug: studio-theme/pricing
 * Categories: studio-theme, call-to-action
 * Keywords: precios, planes, tarifas, suscripción
 * Viewport Width: 1400
 * Description: Tres planes en tarjetas; el central destacado con el color de acento.
 *
 * @package StudioTheme
 */

defined( 'ABSPATH' ) || exit;

$studio_theme_plans = array(
	array(
		'name'     => __( 'Básico', 'studio-theme' ),
		'price'    => __( '29 €', 'studio-theme' ),
		'features' => array(
			__( 'Sitio de una página', 'studio-theme' ),
			__( 'Formulario de contacto', 'studio-theme' ),
			__( 'Soporte por correo', 'studio-theme' ),
		),
		'featured' => false,
	),
	array(
		'name'     => __( 'Profesional', 'studio-theme' ),
		'price'    => __( '79 €', 'studio-theme' ),
		'features' => array(
			__( 'Hasta 10 páginas', 'studio-theme' ),
			__( 'Blog y newsletter', 'studio-theme' ),
			__( 'Soporte prioritario', 'studio-theme' ),
		),
		'featured' => true,
	),
	array(
		'name'     => __( 'Empresa', 'studio-theme' ),
		'price'    => __( '149 €', 'studio-theme' ),
		'features' => array(
			__( 'Páginas ilimitadas', 'studio-theme' ),
			__( 'Varios idiomas', 'studio-theme' ),
			__( 'Acompañamiento mensual', 'studio-theme' ),
		),
		'featured' => false,
	),
);

if ( ! function_exists( 'studio_theme_pricing_card' ) ) {
	/**
	 * Atributos y clases de la tarjeta de un plan (la destacada usa el acento).
	 *
	 * @param bool $featured Plan destacado.
	 * @return array{attrs: string, class: string}
	 */
	function studio_theme_pricing_card( $featured ) {
		$attrs = array(
			'className' => 'is-style-studio-card',
			'style'     => array(
				'spacing'    => array(
					'padding' => array(
						'top'    => 'var:preset|spacing|60',
						'bottom' => 'var:preset|spacing|60',
						'left'   => 'var:preset|spacing|50',
						'right'  => 'var:preset|spacing|50',
					),
				),
				'dimensions' => array( 'minHeight' => '100%' ),
			),
			'layout'    => array( 'type' => 'constrained' ),
		);
		$class = 'wp-block-group is-style-studio-card';
		if ( $featured ) {
			$attrs['backgroundColor'] = 'accent';
			$attrs['textColor']       = 'accent-contrast';
			$class                   .= ' has-accent-contrast-color has-accent-background-color has-text-color has-background';
		}
		return array(
			'attrs' => (string) wp_json_encode( $attrs, JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT | JSON_UNESCAPED_SLASHES ),
			'class' => $class,
		);
	}
}
?>
<!-- wp:group {"align":"wide","style":{"spacing":{"padding":{"top":"var:preset|spacing|70","bottom":"var:preset|spacing|70"}}},"layout":{"type":"constrained","wideSize":"1200px"}} -->
<div class="wp-block-group alignwide" style="padding-top:var(--wp--preset--spacing--70);padding-bottom:var(--wp--preset--spacing--70)"><!-- wp:heading {"textAlign":"center"} -->
<h2 class="wp-block-heading has-text-align-center"><?php esc_html_e( 'Planes sencillos, sin sorpresas', 'studio-theme' ); ?></h2>
<!-- /wp:heading -->

<!-- wp:paragraph {"align":"center","textColor":"contrast-2"} -->
<p class="has-text-align-center has-contrast-2-color has-text-color"><?php esc_html_e( 'Precios mensuales con impuestos incluidos. Cambia de plan cuando quieras.', 'studio-theme' ); ?></p>
<!-- /wp:paragraph -->

<!-- wp:columns {"align":"wide","style":{"spacing":{"margin":{"top":"var:preset|spacing|60"}}}} -->
<div class="wp-block-columns alignwide" style="margin-top:var(--wp--preset--spacing--60)"><?php foreach ( $studio_theme_plans as $studio_theme_plan ) : ?><!-- wp:column -->
<div class="wp-block-column"><?php
$studio_theme_card = studio_theme_pricing_card( $studio_theme_plan['featured'] );
?><!-- wp:group <?php echo $studio_theme_card['attrs']; // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- JSON con < > & ' " codificados. ?> -->
<div class="<?php echo esc_attr( $studio_theme_card['class'] ); ?>" style="min-height:100%;padding-top:var(--wp--preset--spacing--60);padding-right:var(--wp--preset--spacing--50);padding-bottom:var(--wp--preset--spacing--60);padding-left:var(--wp--preset--spacing--50)"><!-- wp:heading {"level":3} -->
<h3 class="wp-block-heading"><?php echo esc_html( $studio_theme_plan['name'] ); ?></h3>
<!-- /wp:heading -->

<!-- wp:paragraph {"fontSize":"xx-large"} -->
<p class="has-xx-large-font-size"><strong><?php echo esc_html( $studio_theme_plan['price'] ); ?></strong></p>
<!-- /wp:paragraph -->

<!-- wp:paragraph {"fontSize":"small"} -->
<p class="has-small-font-size"><?php esc_html_e( 'al mes', 'studio-theme' ); ?></p>
<!-- /wp:paragraph -->

<!-- wp:list -->
<ul class="wp-block-list"><?php foreach ( $studio_theme_plan['features'] as $studio_theme_feature ) : ?><!-- wp:list-item -->
<li><?php echo esc_html( $studio_theme_feature ); ?></li>
<!-- /wp:list-item --><?php endforeach; ?></ul>
<!-- /wp:list -->

<!-- wp:buttons -->
<div class="wp-block-buttons"><?php if ( $studio_theme_plan['featured'] ) : ?><!-- wp:button {"backgroundColor":"base","textColor":"accent"} -->
<div class="wp-block-button"><a class="wp-block-button__link has-accent-color has-base-background-color has-text-color has-background wp-element-button" href="#contacto"><?php esc_html_e( 'Elegir plan', 'studio-theme' ); ?></a></div>
<!-- /wp:button --><?php else : ?><!-- wp:button {"className":"is-style-outline"} -->
<div class="wp-block-button is-style-outline"><a class="wp-block-button__link wp-element-button" href="#contacto"><?php esc_html_e( 'Elegir plan', 'studio-theme' ); ?></a></div>
<!-- /wp:button --><?php endif; ?></div>
<!-- /wp:buttons --></div>
<!-- /wp:group --></div>
<!-- /wp:column --><?php endforeach; ?></div>
<!-- /wp:columns --></div>
<!-- /wp:group -->
