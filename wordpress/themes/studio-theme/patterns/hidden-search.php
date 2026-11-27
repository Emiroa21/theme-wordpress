<?php
/**
 * Title: Buscador
 * Slug: studio-theme/hidden-search
 * Inserter: no
 * Description: Formulario de búsqueda con textos traducibles.
 *
 * @package StudioTheme
 */

defined( 'ABSPATH' ) || exit;

$studio_theme_search_attrs = wp_json_encode(
	array(
		'label'      => __( 'Buscar', 'studio-theme' ),
		'showLabel'  => false,
		'buttonText' => __( 'Buscar', 'studio-theme' ),
	),
	JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT
);
?>
<!-- wp:search <?php echo $studio_theme_search_attrs; // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- JSON con < > & ' " codificados. ?> /-->
