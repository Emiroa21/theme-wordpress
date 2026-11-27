<?php
/**
 * Sincronización del Editor del sitio → archivos del tema.
 *
 * Modo «read» (por defecto): lee las plantillas (wp_template), partes
 * (wp_template_part) y estilos globales guardados en la base de datos para el
 * tema activo, convierte las referencias a menús (core/navigation) y bloques
 * reutilizables (core/block) en marcado portátil y lo devuelve. NO escribe
 * archivos: Node los escribe en una transacción por lotes, así un fallo nunca
 * deja el tema a medias.
 *
 * Modo «clear»: tras escribir los archivos, elimina esos overrides de la base de
 * datos para que los archivos vuelvan a ser la fuente de verdad.
 *
 * @package StudioRuntime
 */

declare(strict_types=1);

require __DIR__ . '/lib/bootstrap.php';

studio_runtime_load_wordpress();

/** Error de referencia circular entre bloques reutilizables o menús. */
final class Studio_Sync_Circular_Reference extends RuntimeException {}

/**
 * Plantillas de la jerarquía que WordPress reconoce sin declararlas en theme.json.
 */
function studio_sync_is_hierarchy_template( string $slug ): bool {
	return 1 === preg_match(
		'/^(index|home|front-page|singular|single|page|archive|author|category|tag|taxonomy|date|search|404|attachment|privacy-policy|embed|paged)(-.+)?$/',
		$slug
	);
}

/**
 * Convierte una lista de bloques en marcado portátil (sin IDs del CMS).
 *
 * @param array<int, array<string, mixed>> $blocks   Bloques de parse_blocks().
 * @param array<int, int>                  $stack    IDs que se están expandiendo (detección de ciclos).
 * @param array<int, string>               $warnings Avisos acumulados.
 * @return array<int, array<string, mixed>>
 */
function studio_sync_portable_blocks( array $blocks, array $stack, array &$warnings ): array {
	$result = array();
	foreach ( $blocks as $block ) {
		$name  = $block['blockName'] ?? null;
		$attrs = is_array( $block['attrs'] ?? null ) ? $block['attrs'] : array();

		// Bloque reutilizable: se sustituye por su contenido.
		if ( 'core/block' === $name && isset( $attrs['ref'] ) ) {
			$ref = (int) $attrs['ref'];
			if ( in_array( $ref, $stack, true ) ) {
				throw new Studio_Sync_Circular_Reference( sprintf( 'Referencia circular en el bloque reutilizable %d.', $ref ) );
			}
			$post = get_post( $ref );
			if ( ! $post instanceof WP_Post || 'wp_block' !== $post->post_type ) {
				$warnings[] = sprintf( 'El bloque reutilizable %d no existe; se omitió.', $ref );
				continue;
			}
			$inner = studio_sync_portable_blocks( parse_blocks( $post->post_content ), array_merge( $stack, array( $ref ) ), $warnings );
			foreach ( $inner as $inner_block ) {
				$result[] = $inner_block;
			}
			continue;
		}

		// Menú: se incrustan sus enlaces y se quita la referencia al wp_navigation.
		if ( 'core/navigation' === $name && isset( $attrs['ref'] ) ) {
			$ref = (int) $attrs['ref'];
			if ( in_array( $ref, $stack, true ) ) {
				throw new Studio_Sync_Circular_Reference( sprintf( 'Referencia circular en el menú %d.', $ref ) );
			}
			$post = get_post( $ref );
			unset( $attrs['ref'] );
			$block['attrs'] = $attrs;
			if ( $post instanceof WP_Post && 'wp_navigation' === $post->post_type ) {
				$inner                 = studio_sync_portable_blocks( parse_blocks( $post->post_content ), array_merge( $stack, array( $ref ) ), $warnings );
				$inner                 = array_values(
					array_filter(
						$inner,
						static function ( $b ) {
							return null !== ( $b['blockName'] ?? null );
						}
					)
				);
				$block['innerBlocks']  = $inner;
				$block['innerContent'] = array_fill( 0, count( $inner ), null );
				$block['innerHTML']    = '';
			} else {
				$warnings[] = sprintf( 'El menú %d no existe; el bloque de navegación queda vacío.', $ref );
			}
			$result[] = $block;
			continue;
		}

		// Parte de plantilla: el atributo «theme» ata la parte a este tema.
		if ( 'core/template-part' === $name && isset( $attrs['theme'] ) ) {
			unset( $attrs['theme'] );
			$block['attrs'] = $attrs;
		}

		if ( ! empty( $block['innerBlocks'] ) ) {
			$block['innerBlocks'] = studio_sync_portable_blocks( $block['innerBlocks'], $stack, $warnings );
		}
		$result[] = $block;
	}
	return $result;
}

/**
 * Overrides de un tipo (wp_template / wp_template_part) del tema activo.
 *
 * @return array<int, WP_Post>
 */
function studio_sync_overrides( string $post_type, string $stylesheet ): array {
	return get_posts(
		array(
			'post_type'      => $post_type,
			'post_status'    => array( 'publish' ),
			'posts_per_page' => -1,
			'orderby'        => 'post_name',
			'order'          => 'ASC',
			'no_found_rows'  => true,
			// phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_tax_query
			'tax_query'      => array(
				array(
					'taxonomy' => 'wp_theme',
					'field'    => 'name',
					'terms'    => $stylesheet,
				),
			),
		)
	);
}

$studio_args       = studio_runtime_args();
$studio_mode       = ( $studio_args['mode'] ?? 'read' ) === 'clear' ? 'clear' : 'read';
$studio_stylesheet = get_stylesheet();

if ( 'clear' === $studio_mode ) {
	$studio_removed = 0;
	foreach ( (array) ( $studio_args['ids'] ?? array() ) as $studio_id ) {
		$studio_post = get_post( (int) $studio_id );
		if ( ! $studio_post instanceof WP_Post || ! in_array( $studio_post->post_type, array( 'wp_template', 'wp_template_part' ), true ) ) {
			continue;
		}
		if ( ! has_term( $studio_stylesheet, 'wp_theme', $studio_post ) ) {
			continue;
		}
		wp_delete_post( (int) $studio_post->ID, true );
		++$studio_removed;
	}

	$studio_gs_id = (int) ( $studio_args['globalStylesId'] ?? 0 );
	$studio_gs    = $studio_gs_id > 0 ? get_post( $studio_gs_id ) : null;
	if ( $studio_gs instanceof WP_Post && 'wp_global_styles' === $studio_gs->post_type ) {
		wp_update_post(
			wp_slash(
				array(
					'ID'           => $studio_gs_id,
					'post_content' => wp_json_encode(
						array(
							'version'                     => 3,
							'isGlobalStylesUserThemeJSON' => true,
						)
					),
				)
			)
		);
	}
	if ( class_exists( 'WP_Theme_JSON_Resolver' ) ) {
		WP_Theme_JSON_Resolver::clean_cached_data();
	}
	studio_runtime_finish( array( 'removed' => $studio_removed ) );
}

$studio_warnings = array();
$studio_ids      = array();
$studio_out      = array(
	'templates' => array(),
	'parts'     => array(),
);

try {
	foreach ( array( 'wp_template' => 'templates', 'wp_template_part' => 'parts' ) as $studio_type => $studio_key ) {
		foreach ( studio_sync_overrides( $studio_type, $studio_stylesheet ) as $studio_post ) {
			$studio_slug = sanitize_title( $studio_post->post_name );
			if ( '' === $studio_slug ) {
				continue;
			}
			$studio_blocks = studio_sync_portable_blocks( parse_blocks( $studio_post->post_content ), array(), $studio_warnings );
			$studio_entry  = array(
				'slug'    => $studio_slug,
				'title'   => $studio_post->post_title,
				'content' => rtrim( serialize_blocks( $studio_blocks ) ) . "\n",
			);
			if ( 'wp_template_part' === $studio_type ) {
				$studio_areas          = wp_get_post_terms( $studio_post->ID, 'wp_template_part_area', array( 'fields' => 'names' ) );
				$studio_entry['area']  = ( ! is_wp_error( $studio_areas ) && ! empty( $studio_areas ) ) ? (string) $studio_areas[0] : 'uncategorized';
			} else {
				$studio_entry['custom'] = ! studio_sync_is_hierarchy_template( $studio_slug );
			}
			$studio_out[ $studio_key ][] = $studio_entry;
			$studio_ids[]                = (int) $studio_post->ID;
		}
	}
} catch ( Studio_Sync_Circular_Reference $studio_error ) {
	studio_runtime_fail( $studio_error->getMessage(), 'CIRCULAR_REFERENCE' );
}

// Estilos globales del usuario para este tema.
$studio_global = null;
$studio_gs_id  = 0;
if ( class_exists( 'WP_Theme_JSON_Resolver' ) ) {
	$studio_user = WP_Theme_JSON_Resolver::get_user_data_from_wp_global_styles( wp_get_theme() );
	if ( is_array( $studio_user ) && ! empty( $studio_user['ID'] ) ) {
		$studio_gs_id   = (int) $studio_user['ID'];
		$studio_decoded = json_decode( (string) ( $studio_user['post_content'] ?? '' ), true );
		if ( is_array( $studio_decoded ) ) {
			$studio_settings = isset( $studio_decoded['settings'] ) && is_array( $studio_decoded['settings'] ) ? $studio_decoded['settings'] : array();
			$studio_styles   = isset( $studio_decoded['styles'] ) && is_array( $studio_decoded['styles'] ) ? $studio_decoded['styles'] : array();
			if ( ! empty( $studio_settings ) || ! empty( $studio_styles ) ) {
				$studio_global = array(
					'settings' => (object) $studio_settings,
					'styles'   => (object) $studio_styles,
				);
			}
		}
	}
}

studio_runtime_finish(
	array(
		'stylesheet'     => $studio_stylesheet,
		'templates'      => $studio_out['templates'],
		'parts'          => $studio_out['parts'],
		'globalStyles'   => $studio_global,
		'globalStylesId' => $studio_gs_id,
		'ids'            => $studio_ids,
		'warnings'       => $studio_warnings,
	)
);
