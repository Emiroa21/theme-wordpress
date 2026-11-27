<?php
/**
 * Tablas propias: registro de cambios (journal) y conflictos.
 *
 * @package PuenteSync
 */

defined( 'ABSPATH' ) || exit;

/**
 * Instalación y actualización del esquema.
 */
final class Puente_Schema {

	/** @return string */
	public static function journal_table() {
		global $wpdb;
		return $wpdb->prefix . 'puente_journal';
	}

	/** @return string */
	public static function conflicts_table() {
		global $wpdb;
		return $wpdb->prefix . 'puente_conflicts';
	}

	/**
	 * Crea o actualiza las tablas (dbDelta) y el identificador del sitio.
	 */
	public static function install() {
		global $wpdb;
		require_once ABSPATH . 'wp-admin/includes/upgrade.php';
		$charset = $wpdb->get_charset_collate();
		$journal = self::journal_table();
		$confl   = self::conflicts_table();

		dbDelta(
			"CREATE TABLE {$journal} (
				seq bigint(20) unsigned NOT NULL AUTO_INCREMENT,
				uuid char(36) NOT NULL,
				object_type varchar(20) NOT NULL,
				action varchar(10) NOT NULL,
				content_hash char(64) NOT NULL DEFAULT '',
				origin_site char(36) NOT NULL,
				status varchar(20) NOT NULL DEFAULT 'pending',
				attempts int(11) NOT NULL DEFAULT 0,
				payload longtext NULL,
				created_at datetime NOT NULL,
				PRIMARY KEY  (seq),
				KEY uuid (uuid),
				KEY origin_site (origin_site)
			) {$charset};"
		);
		dbDelta(
			"CREATE TABLE {$confl} (
				id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
				uuid char(36) NOT NULL,
				object_type varchar(20) NOT NULL,
				peer_id char(36) NOT NULL,
				local_payload longtext NULL,
				remote_payload longtext NULL,
				remote_hash char(64) NOT NULL DEFAULT '',
				status varchar(20) NOT NULL DEFAULT 'open',
				created_at datetime NOT NULL,
				resolved_at datetime NULL,
				PRIMARY KEY  (id),
				KEY uuid (uuid),
				KEY status (status)
			) {$charset};"
		);

		puente_site_id();
		update_option( 'puente_db_version', PUENTE_DB_VERSION, false );
	}

	/**
	 * Actualiza el esquema si cambió la versión (también cubre copias del plugin sin activación).
	 */
	public static function maybe_upgrade() {
		if ( get_option( 'puente_db_version' ) !== PUENTE_DB_VERSION ) {
			self::install();
		}
	}
}
