<?php
/**
 * Identidad portable: cada elemento lleva un UUID v4 (_puente_uuid). El mapeo
 * entre sitios es siempre por UUID, nunca por ID.
 *
 * @package PuenteSync
 */

defined( 'ABSPATH' ) || exit;

/**
 * UUIDs de entradas y términos.
 */
final class Puente_Identity {

	const META         = '_puente_uuid';
	const SYNCED_HASH  = '_puente_synced_hash';
	const SYNCED_OWNER = '_puente_synced_with';

	/**
	 * UUID de una entrada (lo crea si falta).
	 *
	 * @param int $post_id ID local.
	 */
	public static function post_uuid( $post_id ) {
		$uuid = get_post_meta( $post_id, self::META, true );
		if ( ! puente_is_uuid( $uuid ) ) {
			$uuid = wp_generate_uuid4();
			update_post_meta( $post_id, self::META, $uuid );
		}
		return $uuid;
	}

	/**
	 * UUID de un término (lo crea si falta).
	 *
	 * @param int $term_id ID local.
	 */
	public static function term_uuid( $term_id ) {
		$uuid = get_term_meta( $term_id, self::META, true );
		if ( ! puente_is_uuid( $uuid ) ) {
			$uuid = wp_generate_uuid4();
			update_term_meta( $term_id, self::META, $uuid );
		}
		return $uuid;
	}

	/**
	 * ID local de la entrada con ese UUID (cualquier estado), o 0.
	 *
	 * @param string $uuid UUID.
	 */
	public static function find_post( $uuid ) {
		global $wpdb;
		if ( ! puente_is_uuid( $uuid ) ) {
			return 0;
		}
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery
		$id = $wpdb->get_var( $wpdb->prepare( "SELECT post_id FROM {$wpdb->postmeta} WHERE meta_key = %s AND meta_value = %s LIMIT 1", self::META, $uuid ) );
		return $id ? (int) $id : 0;
	}

	/**
	 * ID local del término con ese UUID, o 0.
	 *
	 * @param string $uuid UUID.
	 */
	public static function find_term( $uuid ) {
		global $wpdb;
		if ( ! puente_is_uuid( $uuid ) ) {
			return 0;
		}
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery
		$id = $wpdb->get_var( $wpdb->prepare( "SELECT term_id FROM {$wpdb->termmeta} WHERE meta_key = %s AND meta_value = %s LIMIT 1", self::META, $uuid ) );
		return $id ? (int) $id : 0;
	}

	/**
	 * Hash de la última versión sincronizada de un objeto.
	 *
	 * @param string $type    post|term|attachment.
	 * @param int    $id      ID local.
	 */
	public static function synced_hash( $type, $id ) {
		$hash = 'term' === $type ? get_term_meta( $id, self::SYNCED_HASH, true ) : get_post_meta( $id, self::SYNCED_HASH, true );
		return is_string( $hash ) ? $hash : '';
	}

	/**
	 * @param string $type post|term|attachment.
	 * @param int    $id   ID local.
	 * @param string $hash Hash sincronizado.
	 */
	public static function set_synced_hash( $type, $id, $hash ) {
		if ( 'term' === $type ) {
			update_term_meta( $id, self::SYNCED_HASH, $hash );
		} else {
			update_post_meta( $id, self::SYNCED_HASH, $hash );
		}
	}
}
