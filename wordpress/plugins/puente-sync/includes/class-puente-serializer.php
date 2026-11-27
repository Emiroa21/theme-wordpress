<?php
/**
 * Serialización portable de entradas, términos y medios.
 *
 * Una carga útil no contiene IDs ni URLs del sitio: las relaciones viajan como
 * UUID y las URLs como marcadores. Así el mismo contenido produce el mismo hash
 * en los dos sitios y los conflictos se detectan comparando hashes.
 *
 * @package PuenteSync
 */

defined( 'ABSPATH' ) || exit;

/**
 * Exportación de objetos a cargas útiles portables.
 */
final class Puente_Serializer {

	const FORMAT = 1;

	/** Metadatos que nunca viajan (internos de WordPress o de Puente). */
	const SKIP_META = '/^(_edit_lock|_edit_last|_wp_old_slug|_wp_old_date|_encloseme|_pingme|_wp_trash_meta_.*|_wp_desired_post_slug|_thumbnail_id|_wp_attached_file|_wp_attachment_metadata|_wp_attachment_backup_sizes|_puente_.*)$/';

	/** Tipos de contenido que se sincronizan (además de los públicos). */
	const EXTRA_TYPES = array( 'wp_block', 'wp_navigation' );

	/** Tipos del Editor del sitio (opcionales). */
	const TEMPLATE_TYPES = array( 'wp_template', 'wp_template_part', 'wp_global_styles' );

	/**
	 * Tipos de entrada sincronizados (sin adjuntos, que tienen su propio tipo).
	 *
	 * @return string[]
	 */
	public static function post_types() {
		$types = array_values( array_diff( get_post_types( array( 'public' => true ) ), array( 'attachment' ) ) );
		$types = array_merge( $types, self::EXTRA_TYPES );
		if ( puente_settings()['sync_templates'] ) {
			$types = array_merge( $types, self::TEMPLATE_TYPES );
		}
		return array_values( array_unique( $types ) );
	}

	/**
	 * Taxonomías sincronizadas.
	 *
	 * @return string[]
	 */
	public static function taxonomies() {
		return array_values( get_taxonomies( array( 'public' => true ) ) );
	}

	/**
	 * ¿Esta entrada se sincroniza? (descarta borradores automáticos y revisiones).
	 *
	 * @param WP_Post $post Entrada.
	 */
	public static function is_tracked_post( $post ) {
		if ( ! $post instanceof WP_Post ) {
			return false;
		}
		if ( 'attachment' === $post->post_type ) {
			return true;
		}
		return in_array( $post->post_type, self::post_types(), true )
			&& ! in_array( $post->post_status, array( 'auto-draft', 'inherit' ), true );
	}

	/**
	 * Objeto de un tipo de Puente a partir de un post.
	 *
	 * @param WP_Post $post Entrada.
	 */
	public static function object_type( $post ) {
		return 'attachment' === $post->post_type ? 'attachment' : 'post';
	}

	/**
	 * Metadatos sincronizables (valores ya deserializados).
	 *
	 * @param array<string, string[]> $all Resultado de get_post_meta( $id ) / get_term_meta( $id ).
	 * @return array<string, array<int, mixed>>
	 */
	private static function filter_meta( $all ) {
		$meta = array();
		foreach ( (array) $all as $key => $values ) {
			if ( 1 === preg_match( self::SKIP_META, (string) $key ) ) {
				continue;
			}
			$meta[ $key ] = array_map( 'maybe_unserialize', (array) $values );
		}
		ksort( $meta );
		return $meta;
	}

	/**
	 * UUID de la entrada padre (o null).
	 *
	 * @param int $parent_id ID local.
	 */
	private static function post_ref( $parent_id ) {
		return $parent_id > 0 && get_post( $parent_id ) ? Puente_Identity::post_uuid( $parent_id ) : null;
	}

	/**
	 * Sustituye en el contenido de bloques los IDs locales de medios, bloques
	 * reutilizables y menús por marcadores {{puente:post:UUID}}.
	 *
	 * @param string $content Contenido.
	 */
	public static function tokenize_refs( $content ) {
		$replace_id = static function ( $id ) {
			$id = (int) $id;
			return $id > 0 && get_post( $id ) ? '{{puente:post:' . Puente_Identity::post_uuid( $id ) . '}}' : null;
		};

		// Atributos de comentarios de bloque: "id", "mediaId" y "ref" (aunque haya objetos anidados).
		$content = (string) preg_replace_callback(
			'/(<!--\s+wp:(?:image|cover|media-text|video|audio|file|block|navigation)\s+)(\{.*?\})(\s+\/?-->)/s',
			static function ( $m ) use ( $replace_id ) {
				$attrs = (string) preg_replace_callback(
					'/("(?:id|mediaId|ref)":)(\d+)/',
					static function ( $a ) use ( $replace_id ) {
						$token = $replace_id( $a[2] );
						return null === $token ? $a[0] : $a[1] . '"' . $token . '"';
					},
					$m[2]
				);
				return $m[1] . $attrs . $m[3];
			},
			$content
		);
		// Clases wp-image-N del HTML guardado.
		return (string) preg_replace_callback(
			'/\bwp-image-(\d+)\b/',
			static function ( $m ) use ( $replace_id ) {
				$token = $replace_id( $m[1] );
				return null === $token ? $m[0] : 'wp-image-' . $token;
			},
			$content
		);
	}

	/**
	 * Inverso de tokenize_refs(): marcadores → IDs locales. Devuelve los UUID que no existen aquí.
	 *
	 * @param string   $content    Contenido con marcadores.
	 * @param string[] $unresolved UUID sin equivalente local (salida).
	 */
	public static function resolve_refs( $content, &$unresolved ) {
		$lookup = static function ( $uuid ) use ( &$unresolved ) {
			$id = Puente_Identity::find_post( $uuid );
			if ( ! $id ) {
				$unresolved[] = $uuid;
			}
			return $id;
		};
		$content = (string) preg_replace_callback(
			'/"\{\{puente:post:([0-9a-f-]{36})\}\}"/',
			static function ( $m ) use ( $lookup ) {
				return (string) $lookup( $m[1] );
			},
			(string) $content
		);
		return (string) preg_replace_callback(
			'/\{\{puente:post:([0-9a-f-]{36})\}\}/',
			static function ( $m ) use ( $lookup ) {
				return (string) $lookup( $m[1] );
			},
			$content
		);
	}

	/**
	 * Carga útil de una entrada (cualquier tipo salvo adjuntos).
	 *
	 * @param WP_Post $post Entrada.
	 * @return array<string, mixed>
	 */
	public static function export_post( $post ) {
		$terms = array();
		foreach ( get_object_taxonomies( $post->post_type ) as $taxonomy ) {
			if ( ! in_array( $taxonomy, self::taxonomies(), true ) ) {
				continue;
			}
			$ids = wp_get_object_terms( $post->ID, $taxonomy, array( 'fields' => 'ids' ) );
			if ( is_wp_error( $ids ) || empty( $ids ) ) {
				continue;
			}
			$uuids = array_map( array( 'Puente_Identity', 'term_uuid' ), array_map( 'intval', $ids ) );
			sort( $uuids );
			$terms[ $taxonomy ] = $uuids;
		}
		ksort( $terms );

		$thumbnail = (int) get_post_meta( $post->ID, '_thumbnail_id', true );
		$payload   = array(
			'v'              => self::FORMAT,
			'type'           => 'post',
			'uuid'           => Puente_Identity::post_uuid( $post->ID ),
			'post_type'      => $post->post_type,
			'status'         => $post->post_status,
			'title'          => $post->post_title,
			'content'        => self::tokenize_refs( $post->post_content ),
			'excerpt'        => $post->post_excerpt,
			'slug'           => self::portable_slug( $post ),
			'date_gmt'       => $post->post_date_gmt,
			'menu_order'     => (int) $post->menu_order,
			'comment_status' => $post->comment_status,
			'ping_status'    => $post->ping_status,
			'password'       => $post->post_password,
			'parent'         => self::post_ref( (int) $post->post_parent ),
			'featured'       => $thumbnail > 0 ? self::post_ref( $thumbnail ) : null,
			'terms'          => $terms,
			'meta'           => self::filter_meta( get_post_meta( $post->ID ) ),
		);
		if ( 'wp_template_part' === $post->post_type ) {
			$areas                   = wp_get_object_terms( $post->ID, 'wp_template_part_area', array( 'fields' => 'names' ) );
			$payload['template_area'] = ( ! is_wp_error( $areas ) && $areas ) ? (string) $areas[0] : 'uncategorized';
		}

		$payload         = Puente_Urls::to_tokens( $payload );
		$payload['hash'] = puente_payload_hash( $payload );
		return $payload;
	}

	/**
	 * Los estilos globales llevan el tema en el slug: se vuelve portable.
	 *
	 * @param WP_Post $post Entrada.
	 */
	private static function portable_slug( $post ) {
		if ( 'wp_global_styles' === $post->post_type ) {
			return str_replace( get_stylesheet(), '{{puente:stylesheet}}', $post->post_name );
		}
		return $post->post_name;
	}

	/**
	 * Carga útil de un adjunto (el archivo viaja aparte, en fragmentos con SHA-256).
	 *
	 * @param WP_Post $post Adjunto.
	 * @return array<string, mixed>
	 */
	public static function export_attachment( $post ) {
		$path     = get_attached_file( $post->ID );
		$readable = is_string( $path ) && is_file( $path ) && is_readable( $path );
		$payload  = array(
			'v'         => self::FORMAT,
			'type'      => 'attachment',
			'uuid'      => Puente_Identity::post_uuid( $post->ID ),
			'title'     => $post->post_title,
			'caption'   => $post->post_excerpt,
			'content'   => $post->post_content,
			'slug'      => $post->post_name,
			'date_gmt'  => $post->post_date_gmt,
			'mime'      => $post->post_mime_type,
			'parent'    => self::post_ref( (int) $post->post_parent ),
			'file'      => (string) get_post_meta( $post->ID, '_wp_attached_file', true ),
			'size'      => $readable ? (int) filesize( $path ) : 0,
			'sha256'    => $readable ? hash_file( 'sha256', $path ) : '',
			'meta'      => self::filter_meta( get_post_meta( $post->ID ) ),
		);
		$payload         = Puente_Urls::to_tokens( $payload );
		$payload['hash'] = puente_payload_hash( $payload );
		return $payload;
	}

	/**
	 * Carga útil de un término.
	 *
	 * @param WP_Term $term Término.
	 * @return array<string, mixed>
	 */
	public static function export_term( $term ) {
		$parent  = (int) $term->parent;
		$payload = array(
			'v'           => self::FORMAT,
			'type'        => 'term',
			'uuid'        => Puente_Identity::term_uuid( $term->term_id ),
			'taxonomy'    => $term->taxonomy,
			'name'        => $term->name,
			'slug'        => $term->slug,
			'description' => $term->description,
			'parent'      => $parent > 0 && get_term( $parent ) instanceof WP_Term ? Puente_Identity::term_uuid( $parent ) : null,
			'meta'        => self::filter_meta( get_term_meta( $term->term_id ) ),
		);
		$payload         = Puente_Urls::to_tokens( $payload );
		$payload['hash'] = puente_payload_hash( $payload );
		return $payload;
	}

	/**
	 * Carga útil del objeto local con ese UUID, o null si ya no existe.
	 *
	 * @param string $type post|attachment|term.
	 * @param string $uuid UUID.
	 * @return array<string, mixed>|null
	 */
	public static function export_by_uuid( $type, $uuid ) {
		if ( 'term' === $type ) {
			$id   = Puente_Identity::find_term( $uuid );
			$term = $id ? get_term( $id ) : null;
			return $term instanceof WP_Term ? self::export_term( $term ) : null;
		}
		$id   = Puente_Identity::find_post( $uuid );
		$post = $id ? get_post( $id ) : null;
		if ( ! $post instanceof WP_Post ) {
			return null;
		}
		return 'attachment' === $post->post_type ? self::export_attachment( $post ) : self::export_post( $post );
	}
}
