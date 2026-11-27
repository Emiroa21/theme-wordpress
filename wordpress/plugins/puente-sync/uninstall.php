<?php
/**
 * Desinstalación: elimina tablas, opciones y metadatos de Puente Sync.
 * El contenido sincronizado se conserva.
 *
 * @package PuenteSync
 */

defined( 'WP_UNINSTALL_PLUGIN' ) || exit;

global $wpdb;

$puente_tables = array( $wpdb->prefix . 'puente_journal', $wpdb->prefix . 'puente_conflicts' );
foreach ( $puente_tables as $puente_table ) {
	$wpdb->query( "DROP TABLE IF EXISTS `{$puente_table}`" ); // phpcs:ignore WordPress.DB.DirectDatabaseQuery,WordPress.DB.PreparedSQL.InterpolatedNotPrepared
}

foreach ( array( 'puente_site_id', 'puente_peers', 'puente_pairing_pending', 'puente_settings', 'puente_log', 'puente_db_version', 'puente_force_push' ) as $puente_option ) {
	delete_option( $puente_option );
}

$wpdb->query( $wpdb->prepare( "DELETE FROM {$wpdb->postmeta} WHERE meta_key LIKE %s", $wpdb->esc_like( '_puente_' ) . '%' ) ); // phpcs:ignore WordPress.DB.DirectDatabaseQuery
$wpdb->query( $wpdb->prepare( "DELETE FROM {$wpdb->termmeta} WHERE meta_key LIKE %s", $wpdb->esc_like( '_puente_' ) . '%' ) ); // phpcs:ignore WordPress.DB.DirectDatabaseQuery
