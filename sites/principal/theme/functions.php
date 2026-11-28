<?php
/**
 * Studio Theme: funciones del tema.
 *
 * El tema solo se ocupa de la presentación. La lógica que no debe depender del
 * diseño (bloques propios, tipos de contenido) vive en el plugin Studio Blocks.
 *
 * @package StudioTheme
 */

defined( 'ABSPATH' ) || exit;

if ( ! function_exists( 'studio_theme_setup' ) ) {
	/**
	 * Soportes del tema y estilos del editor.
	 */
	function studio_theme_setup() {
		load_theme_textdomain( 'studio-theme', get_template_directory() . '/languages' );
		add_theme_support( 'wp-block-styles' );
		add_theme_support( 'editor-styles' );
		add_editor_style( 'style.css' );
	}
}
add_action( 'after_setup_theme', 'studio_theme_setup' );

if ( ! function_exists( 'studio_theme_enqueue_styles' ) ) {
	/**
	 * Hoja de estilos del tema en el sitio (complementa a theme.json).
	 */
	function studio_theme_enqueue_styles() {
		wp_enqueue_style(
			'studio-theme',
			get_stylesheet_uri(),
			array(),
			wp_get_theme()->get( 'Version' )
		);
	}
}
add_action( 'wp_enqueue_scripts', 'studio_theme_enqueue_styles' );

if ( ! function_exists( 'studio_theme_register_patterns_and_styles' ) ) {
	/**
	 * Categoría de patrones y estilos de bloque propios.
	 */
	function studio_theme_register_patterns_and_styles() {
		register_block_pattern_category(
			'studio-theme',
			array(
				'label'       => __( 'Studio', 'studio-theme' ),
				'description' => __( 'Secciones listas para usar del tema.', 'studio-theme' ),
			)
		);

		register_block_style(
			'core/group',
			array(
				'name'  => 'studio-card',
				'label' => __( 'Tarjeta', 'studio-theme' ),
			)
		);
	}
}
add_action( 'init', 'studio_theme_register_patterns_and_styles' );
