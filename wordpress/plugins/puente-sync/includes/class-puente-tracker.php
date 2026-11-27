<?php
/**
 * Rastreo de cambios locales.
 *
 * Los cambios se acumulan durante la petición y se registran al final
 * (shutdown) con la carga útil definitiva: guardar una entrada desde el editor
 * dispara muchos hooks (contenido, metadatos, términos) y solo debe quedar un
 * cambio con el estado final.
 *
 * @package PuenteSync
 */

defined( 'ABSPATH' ) || exit;

/**
 * Rastreador.
 */
final class Puente_Tracker {

	/** Mientras se aplican cambios de otro sitio no se registra nada (antibucle). */
	public static $applying = false;

	/** @var array<int, true> */
	private static $dirty_posts = array();

	/** @var array<int, true> */
	private static $dirty_terms = array();

	/** @var int Cambios registrados en esta petición. */
	public static $recorded = 0;

	/**
	 * Engancha los hooks.
	 */
	public static function register() {
		add_action( 'wp_after_insert_post', array( __CLASS__, 'mark_post' ), 10, 1 );
		add_action( 'add_attachment', array( __CLASS__, 'mark_post' ) );
		add_action( 'attachment_updated', array( __CLASS__, 'mark_post' ) );
		add_action( 'set_object_terms', array( __CLASS__, 'mark_post' ) );
		add_action( 'added_post_meta', array( __CLASS__, 'on_post_meta' ), 10, 3 );
		add_action( 'updated_post_meta', array( __CLASS__, 'on_post_meta' ), 10, 3 );
		add_action( 'deleted_post_meta', array( __CLASS__, 'on_post_meta' ), 10, 3 );
		add_action( 'before_delete_post', array( __CLASS__, 'on_delete_post' ), 10, 1 );

		add_action( 'created_term', array( __CLASS__, 'mark_term' ), 10, 1 );
		add_action( 'edited_term', array( __CLASS__, 'mark_term' ), 10, 1 );
		add_action( 'pre_delete_term', array( __CLASS__, 'on_delete_term' ), 10, 2 );

		add_action( 'shutdown', array( __CLASS__, 'flush' ), 5 );
	}

	/**
	 * @param int $post_id Entrada modificada.
	 */
	public static function mark_post( $post_id ) {
		if ( ! self::$applying && $post_id > 0 ) {
			self::$dirty_posts[ (int) $post_id ] = true;
		}
	}

	/**
	 * @param mixed  $meta_ids  IDs de metadatos (no se usa).
	 * @param int    $object_id Entrada.
	 * @param string $meta_key  Clave.
	 */
	public static function on_post_meta( $meta_ids, $object_id, $meta_key ) {
		if ( 1 !== preg_match( '/^(_edit_lock|_edit_last|_puente_.*)$/', (string) $meta_key ) ) {
			self::mark_post( (int) $object_id );
		}
	}

	/**
	 * @param int $term_id Término.
	 */
	public static function mark_term( $term_id ) {
		if ( ! self::$applying && $term_id > 0 ) {
			self::$dirty_terms[ (int) $term_id ] = true;
		}
	}

	/**
	 * Borrado definitivo de una entrada: se registra antes de que desaparezca su UUID.
	 *
	 * @param int $post_id Entrada.
	 */
	public static function on_delete_post( $post_id ) {
		unset( self::$dirty_posts[ (int) $post_id ] );
		if ( self::$applying ) {
			return;
		}
		$post = get_post( $post_id );
		$uuid = get_post_meta( $post_id, Puente_Identity::META, true );
		if ( ! $post instanceof WP_Post || ! puente_is_uuid( $uuid ) || ! Puente_Serializer::is_tracked_post( $post ) ) {
			return;
		}
		$type = Puente_Serializer::object_type( $post );
		if ( Puente_Journal::record( $uuid, $type, 'delete', array( 'type' => $type, 'uuid' => $uuid ) ) ) {
			++self::$recorded;
		}
	}

	/**
	 * @param int    $term_id  Término.
	 * @param string $taxonomy Taxonomía.
	 */
	public static function on_delete_term( $term_id, $taxonomy ) {
		unset( self::$dirty_terms[ (int) $term_id ] );
		if ( self::$applying || ! in_array( $taxonomy, Puente_Serializer::taxonomies(), true ) ) {
			return;
		}
		$uuid = get_term_meta( $term_id, Puente_Identity::META, true );
		if ( puente_is_uuid( $uuid ) && Puente_Journal::record( $uuid, 'term', 'delete', array( 'type' => 'term', 'uuid' => $uuid ) ) ) {
			++self::$recorded;
		}
	}

	/**
	 * Registra los cambios acumulados y, si está activado, los envía al otro sitio.
	 */
	public static function flush() {
		$terms = array_keys( self::$dirty_terms );
		$posts = array_keys( self::$dirty_posts );
		self::$dirty_terms = array();
		self::$dirty_posts = array();

		foreach ( $terms as $term_id ) {
			$term = get_term( $term_id );
			if ( $term instanceof WP_Term && in_array( $term->taxonomy, Puente_Serializer::taxonomies(), true ) ) {
				$payload = Puente_Serializer::export_term( $term );
				if ( Puente_Journal::record( $payload['uuid'], 'term', 'upsert', $payload ) ) {
					++self::$recorded;
				}
			}
		}
		foreach ( $posts as $post_id ) {
			$post = get_post( $post_id );
			if ( ! Puente_Serializer::is_tracked_post( $post ) ) {
				continue;
			}
			$type    = Puente_Serializer::object_type( $post );
			$payload = 'attachment' === $type ? Puente_Serializer::export_attachment( $post ) : Puente_Serializer::export_post( $post );
			$action  = 'trash' === $post->post_status ? 'trash' : 'upsert';
			if ( Puente_Journal::record( $payload['uuid'], $type, $action, $payload ) ) {
				++self::$recorded;
			}
		}

		if ( self::$recorded > 0 && ! self::$applying && puente_settings()['auto_push'] && ! defined( 'PUENTE_DOING_REMOTE' ) ) {
			Puente_Sync::push_all_quietly();
		}
	}
}
