<?php
/**
 * Registro de cambios locales ({prefix}puente_journal).
 *
 * Cada fila es un cambio de un objeto (upsert/trash/delete) con su hash y una
 * instantánea de la carga útil. Solo se registran cambios hechos en este sitio;
 * los cambios que llegan de otro sitio no se registran (antibucle).
 *
 * @package PuenteSync
 */

defined( 'ABSPATH' ) || exit;

/**
 * Journal.
 */
final class Puente_Journal {

	const ACTIONS = array( 'upsert', 'trash', 'delete' );
	const TYPES   = array( 'post', 'attachment', 'term' );

	/**
	 * Añade un cambio. Evita duplicados consecutivos con el mismo hash.
	 *
	 * @param string     $uuid    UUID.
	 * @param string     $type    post|attachment|term.
	 * @param string     $action  upsert|trash|delete.
	 * @param array|null $payload Carga útil (null en borrados sin datos).
	 * @param bool       $always  Registrar aunque el último cambio tenga el mismo hash (reenvío forzado).
	 * @return int Secuencia registrada (0 si no hacía falta).
	 */
	public static function record( $uuid, $type, $action, $payload, $always = false ) {
		global $wpdb;
		if ( ! puente_is_uuid( $uuid ) || ! in_array( $type, self::TYPES, true ) || ! in_array( $action, self::ACTIONS, true ) ) {
			return 0;
		}
		$hash   = is_array( $payload ) && isset( $payload['hash'] ) ? (string) $payload['hash'] : '';
		$table  = Puente_Schema::journal_table();
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery,WordPress.DB.PreparedSQL.InterpolatedNotPrepared
		$latest = $wpdb->get_row( $wpdb->prepare( "SELECT action, content_hash FROM {$table} WHERE uuid = %s ORDER BY seq DESC LIMIT 1", $uuid ), ARRAY_A );
		if ( ! $always && $latest && $latest['action'] === $action && $latest['content_hash'] === $hash ) {
			return 0;
		}
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery
		$wpdb->insert(
			$table,
			array(
				'uuid'         => $uuid,
				'object_type'  => $type,
				'action'       => $action,
				'content_hash' => $hash,
				'origin_site'  => puente_site_id(),
				'status'       => 'pending',
				'attempts'     => 0,
				'payload'      => null === $payload ? null : wp_json_encode( $payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE ),
				'created_at'   => current_time( 'mysql', true ),
			)
		);
		return (int) $wpdb->insert_id;
	}

	/**
	 * Cambios con secuencia mayor que $since, uno por UUID (el último), en orden.
	 *
	 * @param int $since Secuencia exclusiva.
	 * @param int $limit Máximo de cambios.
	 * @return array<int, array{seq:int, uuid:string, type:string, action:string, hash:string, payload:array|null}>
	 */
	public static function since( $since, $limit = 50 ) {
		global $wpdb;
		$table = Puente_Schema::journal_table();
		// Primero se eligen los UUID cuyo último cambio es posterior a $since.
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery,WordPress.DB.PreparedSQL.InterpolatedNotPrepared
		$rows = $wpdb->get_results(
			$wpdb->prepare(
				"SELECT j.* FROM {$table} j INNER JOIN (SELECT uuid, MAX(seq) AS seq FROM {$table} WHERE seq > %d GROUP BY uuid) last ON last.seq = j.seq ORDER BY j.seq ASC LIMIT %d", // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
				(int) $since,
				max( 1, (int) $limit )
			),
			ARRAY_A
		);
		$changes = array();
		foreach ( (array) $rows as $row ) {
			$payload   = null === $row['payload'] ? null : json_decode( (string) $row['payload'], true );
			$changes[] = array(
				'seq'     => (int) $row['seq'],
				'uuid'    => (string) $row['uuid'],
				'type'    => (string) $row['object_type'],
				'action'  => (string) $row['action'],
				'hash'    => (string) $row['content_hash'],
				'payload' => is_array( $payload ) ? $payload : null,
			);
		}
		return $changes;
	}

	/** Última secuencia registrada. */
	public static function latest_seq() {
		global $wpdb;
		$table = Puente_Schema::journal_table();
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery,WordPress.DB.PreparedSQL.InterpolatedNotPrepared
		return (int) $wpdb->get_var( "SELECT MAX(seq) FROM {$table}" );
	}

	/**
	 * Número de UUID con cambios posteriores a $since.
	 *
	 * @param int $since Secuencia.
	 */
	public static function pending_count( $since ) {
		global $wpdb;
		$table = Puente_Schema::journal_table();
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery,WordPress.DB.PreparedSQL.InterpolatedNotPrepared
		return (int) $wpdb->get_var( $wpdb->prepare( "SELECT COUNT(DISTINCT uuid) FROM {$table} WHERE seq > %d", (int) $since ) );
	}

	/**
	 * Cambio actualizado para enviar: para upserts se exporta el estado actual
	 * del objeto (no la instantánea), así nunca viaja una versión antigua.
	 *
	 * @param array $change Cambio de since().
	 * @return array|null Elemento listo para enviar, o null si ya no aplica.
	 */
	public static function to_item( array $change ) {
		if ( 'upsert' === $change['action'] ) {
			$payload = Puente_Serializer::export_by_uuid( $change['type'], $change['uuid'] );
			if ( null === $payload ) {
				return null; // Se borró después; llegará su propio cambio de borrado.
			}
			return array(
				'seq'     => $change['seq'],
				'uuid'    => $change['uuid'],
				'type'    => $change['type'],
				'action'  => 'upsert',
				'hash'    => $payload['hash'],
				'payload' => $payload,
			);
		}
		return array(
			'seq'     => $change['seq'],
			'uuid'    => $change['uuid'],
			'type'    => $change['type'],
			'action'  => $change['action'],
			'hash'    => $change['hash'],
			'payload' => $change['payload'],
		);
	}
}
