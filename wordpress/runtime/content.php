<?php
/**
 * Contenido del sitio para los agentes de IA: listar, crear o actualizar páginas
 * y entradas, portada, menú de navegación e identidad.
 *
 * Solo recibe datos (JSON ya validado en Node) y los guarda con las funciones de
 * WordPress; nunca ejecuta nada de lo recibido. Todo el HTML pasa por
 * wp_kses_post().
 *
 * @package StudioRuntime
 */

declare(strict_types=1);

require __DIR__ . '/lib/bootstrap.php';

studio_runtime_load_wordpress();

$studio_args = studio_runtime_args();

$studio_admins = get_users(
	array(
		'role'   => 'administrator',
		'number' => 1,
		'fields' => 'ID',
	)
);
if ( empty( $studio_admins ) ) {
	studio_runtime_fail( 'El sitio no tiene ningún administrador.' );
}
// El contenido se firma con el administrador, que debe poder publicarlo. No se
// inicia su sesión: así los filtros de saneado de WordPress siguen activos.
$studio_author = (int) $studio_admins[0];
foreach ( array( 'edit_pages', 'publish_pages', 'edit_theme_options' ) as $studio_capability ) {
	if ( ! user_can( $studio_author, $studio_capability ) ) {
		studio_runtime_fail( 'El administrador no tiene el permiso ' . $studio_capability . '.' );
	}
}

/** Entrada o página por slug, en cualquier estado salvo la papelera. */
function studio_content_find( string $slug, string $type ): ?WP_Post {
	$posts = get_posts(
		array(
			'name'             => $slug,
			'post_type'        => $type,
			'post_status'      => array( 'publish', 'draft', 'pending', 'private', 'future' ),
			'numberposts'      => 1,
			'suppress_filters' => true,
		)
	);
	return $posts ? $posts[0] : null;
}

$studio_action = (string) ( $studio_args['action'] ?? '' );

if ( 'list' === $studio_action ) {
	$studio_items = array();
	foreach (
		get_posts(
			array(
				'post_type'   => array( 'page', 'post' ),
				'post_status' => array( 'publish', 'draft' ),
				'numberposts' => 100,
				'orderby'     => 'ID',
				'order'       => 'ASC',
			)
		) as $studio_post
	) {
		$studio_items[] = array(
			'type'   => $studio_post->post_type,
			'slug'   => $studio_post->post_name,
			'title'  => $studio_post->post_title,
			'status' => $studio_post->post_status,
		);
	}
	$studio_front_id = 'page' === get_option( 'show_on_front' ) ? (int) get_option( 'page_on_front' ) : 0;
	studio_runtime_finish(
		array(
			'items'     => $studio_items,
			'frontPage' => $studio_front_id ? (string) get_post_field( 'post_name', $studio_front_id ) : null,
			'title'     => (string) get_option( 'blogname' ),
			'tagline'   => (string) get_option( 'blogdescription' ),
		)
	);
}

if ( 'upsert' === $studio_action ) {
	$studio_type = 'post' === ( $studio_args['type'] ?? '' ) ? 'post' : 'page';
	$studio_slug = sanitize_title( (string) ( $studio_args['slug'] ?? '' ) );
	if ( '' === $studio_slug ) {
		studio_runtime_fail( 'El slug no es válido.' );
	}
	$studio_existing = studio_content_find( $studio_slug, $studio_type );
	$studio_data     = array(
		'post_type'    => $studio_type,
		'post_name'    => $studio_slug,
		'post_title'   => sanitize_text_field( (string) ( $studio_args['title'] ?? '' ) ),
		'post_content' => wp_kses_post( (string) ( $studio_args['content'] ?? '' ) ),
		'post_status'  => 'draft' === ( $studio_args['status'] ?? '' ) ? 'draft' : 'publish',
		'post_author'  => $studio_author,
	);
	if ( isset( $studio_args['excerpt'] ) ) {
		$studio_data['post_excerpt'] = sanitize_textarea_field( (string) $studio_args['excerpt'] );
	}
	if ( $studio_existing ) {
		$studio_data['ID'] = $studio_existing->ID;
	}
	$studio_id = wp_insert_post( wp_slash( $studio_data ), true );
	if ( is_wp_error( $studio_id ) ) {
		studio_runtime_fail( $studio_id->get_error_message() );
	}
	if ( 'page' === $studio_type && isset( $studio_args['template'] ) ) {
		update_post_meta( (int) $studio_id, '_wp_page_template', sanitize_key( (string) $studio_args['template'] ) );
	}
	studio_runtime_finish(
		array(
			'created' => ! $studio_existing,
			'slug'    => (string) get_post_field( 'post_name', (int) $studio_id ),
			'path'    => (string) wp_make_link_relative( (string) get_permalink( (int) $studio_id ) ),
		)
	);
}

if ( 'front_page' === $studio_action ) {
	$studio_front = studio_content_find( sanitize_title( (string) ( $studio_args['slug'] ?? '' ) ), 'page' );
	if ( ! $studio_front || 'publish' !== $studio_front->post_status ) {
		studio_runtime_fail( 'La portada debe ser una página publicada.' );
	}
	$studio_posts_page = null;
	if ( ! empty( $studio_args['postsPageSlug'] ) ) {
		$studio_posts_page = studio_content_find( sanitize_title( (string) $studio_args['postsPageSlug'] ), 'page' );
		if ( ! $studio_posts_page || $studio_posts_page->ID === $studio_front->ID ) {
			studio_runtime_fail( 'La página de entradas debe existir y ser distinta de la portada.' );
		}
	}
	update_option( 'show_on_front', 'page' );
	update_option( 'page_on_front', $studio_front->ID );
	update_option( 'page_for_posts', $studio_posts_page ? $studio_posts_page->ID : 0 );
	studio_runtime_finish( array( 'frontPage' => $studio_front->post_name ) );
}

if ( 'menu' === $studio_action ) {
	$studio_links = array();
	foreach ( (array) ( $studio_args['items'] ?? array() ) as $studio_item ) {
		$studio_label = sanitize_text_field( (string) ( $studio_item['label'] ?? '' ) );
		$studio_attrs = array( 'label' => $studio_label );
		if ( ! empty( $studio_item['pageSlug'] ) ) {
			$studio_page = studio_content_find( sanitize_title( (string) $studio_item['pageSlug'] ), 'page' );
			if ( ! $studio_page ) {
				studio_runtime_fail( sprintf( 'No existe la página «%s» del menú.', sanitize_title( (string) $studio_item['pageSlug'] ) ) );
			}
			$studio_attrs += array(
				'type' => 'page',
				'id'   => $studio_page->ID,
				'url'  => (string) get_permalink( $studio_page ),
				'kind' => 'post-type',
			);
		} else {
			$studio_url = esc_url_raw( (string) ( $studio_item['url'] ?? '' ) );
			if ( '' === $studio_url ) {
				studio_runtime_fail( sprintf( 'El enlace «%s» no tiene una dirección válida.', $studio_label ) );
			}
			$studio_attrs += array(
				'url'  => $studio_url,
				'kind' => 'custom',
			);
		}
		$studio_links[] = get_comment_delimited_block_content( 'core/navigation-link', $studio_attrs, '' );
	}
	$studio_menu = studio_content_find( 'studio-menu', 'wp_navigation' );
	$studio_data = array(
		'post_type'    => 'wp_navigation',
		'post_name'    => 'studio-menu',
		'post_title'   => 'Menú principal',
		'post_content' => implode( "\n", $studio_links ),
		'post_status'  => 'publish',
		'post_author'  => $studio_author,
		// La navegación sin referencia muestra el menú publicado más reciente.
		'post_date'    => current_time( 'mysql' ),
	);
	if ( $studio_menu ) {
		$studio_data['ID']        = $studio_menu->ID;
		$studio_data['edit_date'] = true;
	}
	$studio_id = wp_insert_post( wp_slash( $studio_data ), true );
	if ( is_wp_error( $studio_id ) ) {
		studio_runtime_fail( $studio_id->get_error_message() );
	}
	studio_runtime_finish( array( 'items' => count( $studio_links ) ) );
}

if ( 'identity' === $studio_action ) {
	if ( isset( $studio_args['title'] ) ) {
		update_option( 'blogname', sanitize_text_field( (string) $studio_args['title'] ) );
	}
	if ( isset( $studio_args['tagline'] ) ) {
		update_option( 'blogdescription', sanitize_text_field( (string) $studio_args['tagline'] ) );
	}
	studio_runtime_finish(
		array(
			'title'   => (string) get_option( 'blogname' ),
			'tagline' => (string) get_option( 'blogdescription' ),
		)
	);
}

studio_runtime_fail( 'Acción de contenido no reconocida.' );
