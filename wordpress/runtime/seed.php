<?php
/**
 * Semilla del sitio. Se ejecuta en cada arranque, pero solo actúa una vez por
 * instalación (opción `studio_seeded_at`); los reinicios conservan lo que crea
 * el usuario.
 *
 * En una instalación nueva:
 *  1. Borra solo el contenido de ejemplo de WordPress que no se haya editado.
 *  2. Activa el tema propio del sitio si existe.
 *  3. Aplica el blueprint (sites/<sitio>/blueprint.json, ya validado en Node):
 *     plugins locales, páginas iniciales con patrones, ajustes de lectura,
 *     enlaces permanentes, título y descripción.
 *
 * Las páginas se crean de forma idempotente (por slug): si el script se
 * interrumpe, repetirlo no duplica contenido.
 *
 * @package StudioRuntime
 */

declare(strict_types=1);

require __DIR__ . '/lib/bootstrap.php';

studio_runtime_load_wordpress();
require_once ABSPATH . 'wp-admin/includes/plugin.php';

if ( get_option( 'studio_seeded_at' ) ) {
	studio_runtime_finish( array( 'seeded' => false ) );
}

$studio_args      = studio_runtime_args();
$studio_blueprint = isset( $studio_args['blueprint'] ) && is_array( $studio_args['blueprint'] ) ? $studio_args['blueprint'] : array();
$studio_warnings  = array();
$studio_report    = array(
	'removedDefaults' => array(),
	'theme'           => null,
	'plugins'         => array(),
	'pages'           => array(),
);

/**
 * ¿El contenido de ejemplo sigue intacto (nunca editado)?
 */
function studio_seed_is_untouched_default( int $post_id, string $slug, string $type ): bool {
	$post = get_post( $post_id );
	return $post instanceof WP_Post
		&& $post->post_type === $type
		&& $post->post_name === $slug
		&& $post->post_modified_gmt === $post->post_date_gmt;
}

// 1. Contenido de ejemplo: «¡Hola, mundo!» (con su comentario), página de ejemplo y borrador de privacidad.
$studio_defaults = array(
	array( 1, 'hello-world', 'post' ),
	array( 2, 'sample-page', 'page' ),
	array( 3, 'privacy-policy', 'page' ),
);
foreach ( $studio_defaults as $studio_default ) {
	list( $studio_id, $studio_slug, $studio_type ) = $studio_default;
	if ( studio_seed_is_untouched_default( $studio_id, $studio_slug, $studio_type ) ) {
		wp_delete_post( $studio_id, true );
		$studio_report['removedDefaults'][] = $studio_slug;
	}
}
if ( in_array( 'privacy-policy', $studio_report['removedDefaults'], true ) ) {
	update_option( 'wp_page_for_privacy_policy', 0 );
}

// 2. Tema propio del sitio (Node pasa su carpeta).
$studio_theme_slug = sanitize_key( (string) ( $studio_args['theme'] ?? 'studio-theme' ) );
$studio_theme      = wp_get_theme( $studio_theme_slug );
if ( $studio_theme->exists() && ! $studio_theme->errors() ) {
	switch_theme( $studio_theme_slug );
	$studio_report['theme'] = $studio_theme_slug;
} else {
	$studio_warnings[] = sprintf( 'El tema %s no existe o tiene errores; se mantiene el tema predeterminado.', $studio_theme_slug );
}

// 3a. Plugins locales (solo carpetas de wordpress/plugins montadas en wp-content/plugins).
$studio_installed = get_plugins();
foreach ( (array) ( $studio_blueprint['plugins'] ?? array() ) as $studio_plugin_slug ) {
	$studio_plugin_slug = sanitize_key( (string) $studio_plugin_slug );
	$studio_file        = null;
	foreach ( array_keys( $studio_installed ) as $studio_candidate ) {
		if ( dirname( $studio_candidate ) === $studio_plugin_slug ) {
			$studio_file = $studio_candidate;
			break;
		}
	}
	if ( null === $studio_file ) {
		$studio_warnings[] = sprintf( 'Plugin «%s» no encontrado.', $studio_plugin_slug );
		continue;
	}
	$studio_result = activate_plugin( $studio_file );
	if ( is_wp_error( $studio_result ) ) {
		$studio_warnings[] = sprintf( 'No se pudo activar «%s»: %s', $studio_plugin_slug, $studio_result->get_error_message() );
		continue;
	}
	$studio_report['plugins'][] = $studio_plugin_slug;
}

// 3b. Páginas iniciales con patrones del tema.
$studio_page_ids = array();
foreach ( (array) ( $studio_blueprint['pages'] ?? array() ) as $studio_page ) {
	$studio_slug  = sanitize_title( (string) ( $studio_page['slug'] ?? '' ) );
	$studio_title = sanitize_text_field( (string) ( $studio_page['title'] ?? '' ) );
	if ( '' === $studio_slug || '' === $studio_title ) {
		continue;
	}

	$studio_existing = get_page_by_path( $studio_slug, OBJECT, 'page' );
	if ( $studio_existing instanceof WP_Post ) {
		$studio_page_ids[ $studio_slug ] = (int) $studio_existing->ID;
		continue;
	}

	$studio_blocks = array();
	foreach ( (array) ( $studio_page['patterns'] ?? array() ) as $studio_pattern ) {
		$studio_pattern = (string) $studio_pattern;
		if ( 1 !== preg_match( '#^[a-z0-9-]+/[a-z0-9-]+$#', $studio_pattern ) ) {
			$studio_warnings[] = sprintf( 'Patrón inválido «%s».', $studio_pattern );
			continue;
		}
		$studio_blocks[] = '<!-- wp:pattern ' . wp_json_encode( array( 'slug' => $studio_pattern ) ) . ' /-->';
	}

	$studio_post_id = wp_insert_post(
		wp_slash(
			array(
				'post_type'    => 'page',
				'post_status'  => 'publish',
				'post_name'    => $studio_slug,
				'post_title'   => $studio_title,
				'post_content' => implode( "\n\n", $studio_blocks ),
			)
		),
		true
	);
	if ( is_wp_error( $studio_post_id ) ) {
		studio_runtime_fail( sprintf( 'No se pudo crear la página «%s»: %s', $studio_slug, $studio_post_id->get_error_message() ) );
	}

	$studio_template = isset( $studio_page['template'] ) ? sanitize_key( (string) $studio_page['template'] ) : '';
	if ( '' !== $studio_template ) {
		update_post_meta( (int) $studio_post_id, '_wp_page_template', $studio_template );
	}
	$studio_page_ids[ $studio_slug ] = (int) $studio_post_id;
	$studio_report['pages'][]        = $studio_slug;
}

// 3c. Ajustes de lectura.
$studio_reading = (array) ( $studio_blueprint['reading'] ?? array() );
$studio_front   = ( $studio_reading['showOnFront'] ?? 'posts' ) === 'page' ? 'page' : 'posts';
update_option( 'show_on_front', $studio_front );
if ( 'page' === $studio_front ) {
	$studio_front_slug = (string) ( $studio_reading['pageOnFront'] ?? '' );
	if ( ! isset( $studio_page_ids[ $studio_front_slug ] ) ) {
		studio_runtime_fail( sprintf( 'La portada «%s» no se creó.', $studio_front_slug ) );
	}
	update_option( 'page_on_front', $studio_page_ids[ $studio_front_slug ] );
}
if ( isset( $studio_reading['pageForPosts'] ) && isset( $studio_page_ids[ (string) $studio_reading['pageForPosts'] ] ) ) {
	update_option( 'page_for_posts', $studio_page_ids[ (string) $studio_reading['pageForPosts'] ] );
}
if ( isset( $studio_reading['postsPerPage'] ) ) {
	update_option( 'posts_per_page', max( 1, min( 100, (int) $studio_reading['postsPerPage'] ) ) );
}

// 3d. Enlaces permanentes, título y descripción.
$studio_permalinks = (string) ( $studio_blueprint['permalinkStructure'] ?? '/%postname%/' );
update_option( 'permalink_structure', sanitize_option( 'permalink_structure', $studio_permalinks ) );
flush_rewrite_rules( false );

if ( isset( $studio_blueprint['siteTitle'] ) ) {
	update_option( 'blogname', sanitize_text_field( (string) $studio_blueprint['siteTitle'] ) );
}
if ( isset( $studio_blueprint['tagline'] ) ) {
	update_option( 'blogdescription', sanitize_text_field( (string) $studio_blueprint['tagline'] ) );
}

update_option( 'studio_seeded_at', gmdate( 'c' ), false );

studio_runtime_finish(
	array(
		'seeded'   => true,
		'report'   => $studio_report,
		'warnings' => $studio_warnings,
	)
);
