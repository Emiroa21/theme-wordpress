<?php
/**
 * Aplica en este sitio un cambio recibido del otro sitio.
 *
 * Regla de conflicto: si el objeto local cambió desde la última sincronización
 * (su hash actual ya no es el hash sincronizado) y llega una versión distinta,
 * no se sobrescribe nada: se devuelve «conflict» con la versión local.
 *
 * @package PuenteSync
 */

defined( 'ABSPATH' ) || exit;

/**
 * Aplicador.
 */
final class Puente_Applier {

	/**
	 * @param array $item  Elemento {uuid, type, action, hash, payload}.
	 * @param bool  $force Aplicar aunque haya conflicto (resolución «Usar remoto» o «Conservar local» en el otro lado).
	 * @return array{status:string, uuid:string, message?:string, local?:array, unresolved?:bool}
	 */
	public static function apply( array $item, $force = false ) {
		$uuid   = isset( $item['uuid'] ) ? (string) $item['uuid'] : '';
		$type   = isset( $item['type'] ) ? (string) $item['type'] : '';
		$action = isset( $item['action'] ) ? (string) $item['action'] : '';
		if ( ! puente_is_uuid( $uuid ) || ! in_array( $type, Puente_Journal::TYPES, true ) || ! in_array( $action, Puente_Journal::ACTIONS, true ) ) {
			return self::result( 'error', $uuid, __( 'Elemento mal formado.', 'puente-sync' ) );
		}
		$payload = isset( $item['payload'] ) && is_array( $item['payload'] ) ? $item['payload'] : null;
		if ( 'upsert' === $action ) {
			if ( null === $payload || ( $payload['uuid'] ?? '' ) !== $uuid || ( $payload['type'] ?? '' ) !== $type ) {
				return self::result( 'error', $uuid, __( 'Carga útil ausente o de otro objeto.', 'puente-sync' ) );
			}
			if ( ! hash_equals( puente_payload_hash( $payload ), (string) ( $payload['hash'] ?? '' ) ) ) {
				return self::result( 'error', $uuid, __( 'El hash de la carga útil no coincide (datos alterados).', 'puente-sync' ) );
			}
		}

		$local_id = 'term' === $type ? Puente_Identity::find_term( $uuid ) : Puente_Identity::find_post( $uuid );

		Puente_Tracker::$applying = true;
		kses_remove_filters();
		try {
			if ( $local_id ) {
				$incoming = 'upsert' === $action ? (string) $payload['hash'] : 'deleted';
				$check    = self::conflict_check( $type, $local_id, $incoming, $force );
				if ( null !== $check ) {
					$check['uuid'] = $uuid;
					return $check;
				}
			}
			if ( 'delete' === $action || 'trash' === $action ) {
				if ( ! $local_id ) {
					return self::result( 'unchanged', $uuid );
				}
				if ( 'term' === $type ) {
					$term = get_term( $local_id );
					if ( $term instanceof WP_Term ) {
						wp_delete_term( $local_id, $term->taxonomy );
					}
				} elseif ( 'trash' === $action ) {
					wp_trash_post( $local_id );
					Puente_Identity::set_synced_hash( $type, $local_id, self::current_hash( $type, $local_id ) );
				} else {
					wp_delete_post( $local_id, true );
				}
				return self::result( 'applied', $uuid );
			}

			$unresolved = array();
			if ( 'term' === $type ) {
				$id = self::upsert_term( $payload, $local_id, $unresolved );
			} elseif ( 'attachment' === $type ) {
				$id = self::upsert_attachment( $payload, $local_id, $unresolved );
			} else {
				$id = self::upsert_post( $payload, $local_id, $unresolved );
			}
			if ( is_wp_error( $id ) ) {
				return self::result( 'error', $uuid, $id->get_error_message() );
			}
			Puente_Identity::set_synced_hash( $type, $id, self::current_hash( $type, $id ) );
			$result               = self::result( 'applied', $uuid );
			$result['unresolved'] = ! empty( $unresolved );
			return $result;
		} finally {
			kses_init_filters();
			Puente_Tracker::$applying = false;
		}
	}

	/**
	 * @param string $status  Estado.
	 * @param string $uuid    UUID.
	 * @param string $message Mensaje.
	 */
	private static function result( $status, $uuid, $message = '' ) {
		$result = array(
			'status' => $status,
			'uuid'   => $uuid,
		);
		if ( '' !== $message ) {
			$result['message'] = $message;
		}
		return $result;
	}

	/**
	 * Hash de la versión local actual.
	 *
	 * @param string $type Tipo.
	 * @param int    $id   ID local.
	 */
	public static function current_hash( $type, $id ) {
		if ( 'term' === $type ) {
			$term = get_term( $id );
			return $term instanceof WP_Term ? Puente_Serializer::export_term( $term )['hash'] : '';
		}
		$post = get_post( $id );
		if ( ! $post instanceof WP_Post ) {
			return '';
		}
		return 'attachment' === $post->post_type ? Puente_Serializer::export_attachment( $post )['hash'] : Puente_Serializer::export_post( $post )['hash'];
	}

	/**
	 * Null si se puede aplicar; si no, el resultado (sin cambios o conflicto).
	 *
	 * @param string $type     Tipo.
	 * @param int    $id       ID local.
	 * @param string $incoming Hash entrante (o «deleted»).
	 * @param bool   $force    Forzar.
	 */
	private static function conflict_check( $type, $id, $incoming, $force ) {
		$local_hash = self::current_hash( $type, $id );
		if ( $local_hash === $incoming ) {
			Puente_Identity::set_synced_hash( $type, $id, $local_hash );
			return array( 'status' => 'unchanged' );
		}
		if ( $force ) {
			return null;
		}
		$synced = Puente_Identity::synced_hash( $type, $id );
		if ( '' !== $synced && $synced === $local_hash ) {
			return null; // No cambió aquí desde la última sincronización: se puede aplicar.
		}
		$local = 'term' === $type ? Puente_Serializer::export_term( get_term( $id ) ) : Puente_Serializer::export_by_uuid( $type, Puente_Identity::post_uuid( $id ) );
		return array(
			'status'  => 'conflict',
			'message' => __( 'El objeto cambió en los dos sitios desde la última sincronización.', 'puente-sync' ),
			'local'   => $local,
		);
	}

	/**
	 * Sustituye los metadatos sincronizables por los de la carga útil.
	 *
	 * @param string $kind     post|term.
	 * @param int    $id       ID local.
	 * @param array  $incoming Metadatos (clave → valores).
	 */
	private static function replace_meta( $kind, $id, array $incoming ) {
		$current = 'term' === $kind ? get_term_meta( $id ) : get_post_meta( $id );
		foreach ( array_keys( (array) $current ) as $key ) {
			if ( 1 !== preg_match( Puente_Serializer::SKIP_META, (string) $key ) && ! array_key_exists( $key, $incoming ) ) {
				'term' === $kind ? delete_term_meta( $id, $key ) : delete_post_meta( $id, $key );
			}
		}
		foreach ( $incoming as $key => $values ) {
			$key = (string) $key;
			if ( 1 === preg_match( Puente_Serializer::SKIP_META, $key ) || '' === $key ) {
				continue;
			}
			'term' === $kind ? delete_term_meta( $id, $key ) : delete_post_meta( $id, $key );
			foreach ( (array) $values as $value ) {
				'term' === $kind ? add_term_meta( $id, $key, wp_slash( $value ) ) : add_post_meta( $id, $key, wp_slash( $value ) );
			}
		}
	}

	/** Autor para contenido nuevo: el primer administrador (los usuarios no viajan). */
	private static function default_author() {
		$ids = get_users(
			array(
				'role'    => 'administrator',
				'orderby' => 'ID',
				'order'   => 'ASC',
				'number'  => 1,
				'fields'  => 'ID',
			)
		);
		return $ids ? (int) $ids[0] : 0;
	}

	/**
	 * @param array    $payload    Carga útil (con marcadores).
	 * @param int      $id         ID local (0 = nuevo).
	 * @param string[] $unresolved Referencias sin resolver (salida).
	 * @return int|WP_Error
	 */
	private static function upsert_post( array $payload, $id, array &$unresolved ) {
		if ( ! in_array( $payload['post_type'], Puente_Serializer::post_types(), true ) ) {
			return new WP_Error( 'puente_type', sprintf( /* translators: %s: post type */ __( 'Tipo de contenido no sincronizado aquí: %s', 'puente-sync' ), $payload['post_type'] ) );
		}
		$data    = Puente_Urls::from_tokens( $payload );
		$parent  = self::resolve_post( $data['parent'], $unresolved );
		$slug    = str_replace( '{{puente:stylesheet}}', get_stylesheet(), (string) $data['slug'] );
		$postarr = array(
			'post_type'      => $payload['post_type'],
			'post_status'    => sanitize_key( $data['status'] ),
			'post_title'     => (string) $data['title'],
			'post_content'   => Puente_Serializer::resolve_refs( (string) $data['content'], $unresolved ),
			'post_excerpt'   => (string) $data['excerpt'],
			'post_name'      => $slug,
			'post_date_gmt'  => (string) $data['date_gmt'],
			'post_date'      => get_date_from_gmt( (string) $data['date_gmt'] ),
			'menu_order'     => (int) $data['menu_order'],
			'comment_status' => sanitize_key( $data['comment_status'] ),
			'ping_status'    => sanitize_key( $data['ping_status'] ),
			'post_password'  => (string) $data['password'],
			'post_parent'    => $parent,
		);
		if ( $id ) {
			$postarr['ID'] = $id;
			$result        = wp_update_post( wp_slash( $postarr ), true );
		} else {
			$postarr['post_author'] = self::default_author();
			$result                 = wp_insert_post( wp_slash( $postarr ), true );
		}
		if ( is_wp_error( $result ) ) {
			return $result;
		}
		$id = (int) $result;
		update_post_meta( $id, Puente_Identity::META, $payload['uuid'] );
		self::replace_meta( 'post', $id, (array) $data['meta'] );

		$types_taxonomies = array_intersect( get_object_taxonomies( $payload['post_type'] ), Puente_Serializer::taxonomies() );
		foreach ( $types_taxonomies as $taxonomy ) {
			$ids = array();
			foreach ( (array) ( $data['terms'][ $taxonomy ] ?? array() ) as $term_uuid ) {
				$term_id = Puente_Identity::find_term( (string) $term_uuid );
				if ( $term_id ) {
					$ids[] = $term_id;
				} else {
					$unresolved[] = (string) $term_uuid;
				}
			}
			wp_set_object_terms( $id, $ids, $taxonomy );
		}

		if ( ! empty( $data['featured'] ) ) {
			$thumb = self::resolve_post( $data['featured'], $unresolved );
			if ( $thumb ) {
				set_post_thumbnail( $id, $thumb );
			}
		} else {
			delete_post_thumbnail( $id );
		}

		if ( in_array( $payload['post_type'], Puente_Serializer::TEMPLATE_TYPES, true ) ) {
			wp_set_object_terms( $id, get_stylesheet(), 'wp_theme' );
			if ( 'wp_template_part' === $payload['post_type'] && ! empty( $data['template_area'] ) ) {
				wp_set_object_terms( $id, sanitize_key( $data['template_area'] ), 'wp_template_part_area' );
			}
		}
		return $id;
	}

	/**
	 * @param string|null $uuid       UUID o null.
	 * @param string[]    $unresolved Salida.
	 */
	private static function resolve_post( $uuid, array &$unresolved ) {
		if ( empty( $uuid ) ) {
			return 0;
		}
		$id = Puente_Identity::find_post( (string) $uuid );
		if ( ! $id ) {
			$unresolved[] = (string) $uuid;
		}
		return $id;
	}

	/**
	 * @param array    $payload    Carga útil.
	 * @param int      $id         ID local.
	 * @param string[] $unresolved Salida.
	 * @return int|WP_Error
	 */
	private static function upsert_term( array $payload, $id, array &$unresolved ) {
		$taxonomy = (string) $payload['taxonomy'];
		if ( ! taxonomy_exists( $taxonomy ) || ! in_array( $taxonomy, Puente_Serializer::taxonomies(), true ) ) {
			return new WP_Error( 'puente_taxonomy', sprintf( /* translators: %s: taxonomy */ __( 'Taxonomía no disponible aquí: %s', 'puente-sync' ), $taxonomy ) );
		}
		$data   = Puente_Urls::from_tokens( $payload );
		$parent = 0;
		if ( ! empty( $data['parent'] ) ) {
			$parent = Puente_Identity::find_term( (string) $data['parent'] );
			if ( ! $parent ) {
				$unresolved[] = (string) $data['parent'];
			}
		}
		$args = array(
			'slug'        => (string) $data['slug'],
			'description' => (string) $data['description'],
			'parent'      => $parent,
		);
		if ( $id ) {
			$args['name'] = (string) $data['name'];
			$result       = wp_update_term( $id, $taxonomy, wp_slash( $args ) );
		} else {
			$result = wp_insert_term( wp_slash( (string) $data['name'] ), $taxonomy, wp_slash( $args ) );
			if ( is_wp_error( $result ) && 'term_exists' === $result->get_error_code() ) {
				// Mismo nombre/slug ya existe aquí sin UUID: se adopta en lugar de duplicarlo.
				$result = array( 'term_id' => (int) $result->get_error_data() );
			}
		}
		if ( is_wp_error( $result ) ) {
			return $result;
		}
		$id = (int) $result['term_id'];
		update_term_meta( $id, Puente_Identity::META, $payload['uuid'] );
		self::replace_meta( 'term', $id, (array) $data['meta'] );
		return $id;
	}

	/**
	 * Ruta relativa segura dentro de uploads.
	 *
	 * @param string $relative Ruta del origen (p. ej. 2026/11/foto.jpg).
	 */
	private static function safe_relative( $relative ) {
		$parts = array();
		foreach ( explode( '/', str_replace( '\\', '/', (string) $relative ) ) as $segment ) {
			if ( '' === $segment || '.' === $segment || '..' === $segment ) {
				continue;
			}
			$parts[] = sanitize_file_name( $segment );
		}
		return implode( '/', array_filter( $parts ) );
	}

	/**
	 * @param array    $payload    Carga útil del adjunto.
	 * @param int      $id         ID local.
	 * @param string[] $unresolved Salida.
	 * @return int|WP_Error
	 */
	private static function upsert_attachment( array $payload, $id, array &$unresolved ) {
		$data    = Puente_Urls::from_tokens( $payload );
		$sha     = (string) $payload['sha256'];
		$current = $id ? Puente_Media::local_file( $id ) : null;
		$file    = $current;

		if ( '' !== $sha && ( null === $current || ! hash_equals( $sha, (string) hash_file( 'sha256', $current ) ) ) ) {
			if ( ! Puente_Media::is_staged( $sha ) ) {
				return new WP_Error( 'puente_media_missing', __( 'El archivo del adjunto no ha llegado todavía.', 'puente-sync' ) );
			}
			$uploads  = wp_upload_dir( null, false );
			$relative = self::safe_relative( (string) $data['file'] );
			if ( '' === $relative ) {
				$relative = gmdate( 'Y/m' ) . '/' . $sha . '.bin';
			}
			$dir  = trailingslashit( $uploads['basedir'] ) . dirname( $relative );
			$name = basename( $relative );
			wp_mkdir_p( $dir );
			if ( file_exists( $dir . '/' . $name ) && ! hash_equals( $sha, (string) hash_file( 'sha256', $dir . '/' . $name ) ) ) {
				$name = wp_unique_filename( $dir, $name );
			}
			$file = $dir . '/' . $name;
			if ( ! copy( Puente_Media::staged_path( $sha ), $file ) ) {
				return new WP_Error( 'puente_media_write', __( 'No se pudo copiar el archivo a uploads.', 'puente-sync' ) );
			}
			wp_delete_file( Puente_Media::staged_path( $sha ) );
		}

		$postarr = array(
			'post_title'     => (string) $data['title'],
			'post_excerpt'   => (string) $data['caption'],
			'post_content'   => (string) $data['content'],
			'post_name'      => (string) $data['slug'],
			'post_mime_type' => sanitize_mime_type( (string) $data['mime'] ),
			'post_status'    => 'inherit',
			'post_date_gmt'  => (string) $data['date_gmt'],
			'post_date'      => get_date_from_gmt( (string) $data['date_gmt'] ),
			'post_parent'    => self::resolve_post( $data['parent'], $unresolved ),
		);
		if ( $id ) {
			$postarr['ID'] = $id;
			$result        = wp_update_post( wp_slash( $postarr ), true );
		} else {
			$postarr['post_author'] = self::default_author();
			$result                 = wp_insert_attachment( wp_slash( $postarr ), $file ? $file : '', 0, true );
		}
		if ( is_wp_error( $result ) ) {
			return $result;
		}
		$id = (int) $result;
		update_post_meta( $id, Puente_Identity::META, $payload['uuid'] );
		if ( $file && $file !== $current ) {
			update_attached_file( $id, $file );
			require_once ABSPATH . 'wp-admin/includes/image.php';
			wp_update_attachment_metadata( $id, wp_generate_attachment_metadata( $id, $file ) );
		}
		self::replace_meta( 'post', $id, (array) $data['meta'] );
		return $id;
	}
}
