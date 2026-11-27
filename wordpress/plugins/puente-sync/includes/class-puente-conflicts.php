<?php
/**
 * Conflictos: nada se sobrescribe sin decisión humana.
 *
 * Cada conflicto guarda la versión local y la remota. Se resuelve con
 * «Conservar local» (se reenvía la versión local forzada) o «Usar remoto»
 * (se aplica aquí la versión remota forzada).
 *
 * @package PuenteSync
 */

defined( 'ABSPATH' ) || exit;

/**
 * Conflictos.
 */
final class Puente_Conflicts {

	const FORCE_OPTION = 'puente_force_push';

	/**
	 * Registra (o actualiza) el conflicto abierto de un objeto.
	 *
	 * @param string     $peer_id Par.
	 * @param string     $uuid    UUID.
	 * @param string     $type    Tipo.
	 * @param array|null $local   Versión local.
	 * @param array|null $remote  Versión remota.
	 */
	public static function record( $peer_id, $uuid, $type, $local, $remote ) {
		global $wpdb;
		$table = Puente_Schema::conflicts_table();
		$data  = array(
			'uuid'           => $uuid,
			'object_type'    => $type,
			'peer_id'        => $peer_id,
			'local_payload'  => wp_json_encode( $local, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE ),
			'remote_payload' => wp_json_encode( $remote, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE ),
			'remote_hash'    => is_array( $remote ) && isset( $remote['hash'] ) ? (string) $remote['hash'] : '',
			'status'         => 'open',
			'created_at'     => current_time( 'mysql', true ),
		);
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery,WordPress.DB.PreparedSQL.InterpolatedNotPrepared
		$existing = $wpdb->get_var( $wpdb->prepare( "SELECT id FROM {$table} WHERE uuid = %s AND status = 'open' LIMIT 1", $uuid ) );
		if ( $existing ) {
			$wpdb->update( $table, $data, array( 'id' => (int) $existing ) ); // phpcs:ignore WordPress.DB.DirectDatabaseQuery
		} else {
			$wpdb->insert( $table, $data ); // phpcs:ignore WordPress.DB.DirectDatabaseQuery
		}
		Puente_Log::add( 'warning', sprintf( /* translators: %s: title */ __( 'Conflicto en «%s»: revisa la pestaña Conflictos.', 'puente-sync' ), self::label( $local, $remote ) ) );
	}

	/**
	 * Título legible de un conflicto.
	 *
	 * @param array|null $local  Local.
	 * @param array|null $remote Remota.
	 */
	public static function label( $local, $remote ) {
		foreach ( array( $local, $remote ) as $payload ) {
			if ( is_array( $payload ) ) {
				foreach ( array( 'title', 'name', 'uuid' ) as $field ) {
					if ( ! empty( $payload[ $field ] ) ) {
						return (string) $payload[ $field ];
					}
				}
			}
		}
		return __( '(sin título)', 'puente-sync' );
	}

	/**
	 * @return array<int, array<string, mixed>>
	 */
	public static function open() {
		global $wpdb;
		$table = Puente_Schema::conflicts_table();
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery,WordPress.DB.PreparedSQL.InterpolatedNotPrepared
		$rows = (array) $wpdb->get_results( "SELECT * FROM {$table} WHERE status = 'open' ORDER BY id DESC", ARRAY_A );
		return array_map( array( __CLASS__, 'hydrate' ), $rows );
	}

	/** Número de conflictos abiertos. */
	public static function count_open() {
		global $wpdb;
		$table = Puente_Schema::conflicts_table();
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery,WordPress.DB.PreparedSQL.InterpolatedNotPrepared
		return (int) $wpdb->get_var( "SELECT COUNT(*) FROM {$table} WHERE status = 'open'" );
	}

	/**
	 * @param int $id Conflicto.
	 * @return array<string, mixed>|null
	 */
	public static function get( $id ) {
		global $wpdb;
		$table = Puente_Schema::conflicts_table();
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery,WordPress.DB.PreparedSQL.InterpolatedNotPrepared
		$row = $wpdb->get_row( $wpdb->prepare( "SELECT * FROM {$table} WHERE id = %d", (int) $id ), ARRAY_A );
		return $row ? self::hydrate( $row ) : null;
	}

	/**
	 * @param array $row Fila.
	 */
	private static function hydrate( array $row ) {
		$row['id']     = (int) $row['id'];
		$row['local']  = json_decode( (string) $row['local_payload'], true );
		$row['remote'] = json_decode( (string) $row['remote_payload'], true );
		$row['label']  = self::label( $row['local'], $row['remote'] );
		unset( $row['local_payload'], $row['remote_payload'] );
		return $row;
	}

	/**
	 * Resuelve un conflicto.
	 *
	 * @param int    $id         Conflicto.
	 * @param string $resolution local|remote.
	 * @return true|WP_Error
	 */
	public static function resolve( $id, $resolution ) {
		global $wpdb;
		$conflict = self::get( $id );
		if ( ! $conflict || 'open' !== $conflict['status'] ) {
			return new WP_Error( 'puente_conflict_missing', __( 'El conflicto no existe o ya se resolvió.', 'puente-sync' ), array( 'status' => 404 ) );
		}
		if ( 'remote' === $resolution ) {
			$remote = $conflict['remote'];
			if ( ! is_array( $remote ) ) {
				return new WP_Error( 'puente_conflict_remote', __( 'No hay versión remota que aplicar.', 'puente-sync' ) );
			}
			if ( 'attachment' === $conflict['object_type'] && ! empty( $remote['sha256'] ) && ! Puente_Media::is_staged( (string) $remote['sha256'] ) ) {
				$peer = Puente_Peers::get( (string) $conflict['peer_id'] );
				if ( $peer ) {
					$download = Puente_Media::download( $peer, $remote );
					if ( is_wp_error( $download ) ) {
						return $download;
					}
				}
			}
			$result = Puente_Applier::apply(
				array(
					'uuid'    => $conflict['uuid'],
					'type'    => $conflict['object_type'],
					'action'  => 'upsert',
					'hash'    => $remote['hash'] ?? '',
					'payload' => $remote,
				),
				true
			);
			if ( 'error' === $result['status'] ) {
				return new WP_Error( 'puente_conflict_apply', $result['message'] ?? __( 'No se pudo aplicar la versión remota.', 'puente-sync' ) );
			}
		} elseif ( 'local' === $resolution ) {
			// Se reenviará la versión local forzada en el próximo envío.
			$force                      = get_option( self::FORCE_OPTION, array() );
			$force                      = is_array( $force ) ? $force : array();
			$force[ $conflict['uuid'] ] = true;
			update_option( self::FORCE_OPTION, $force, false );
			$payload = Puente_Serializer::export_by_uuid( (string) $conflict['object_type'], (string) $conflict['uuid'] );
			Puente_Journal::record(
				(string) $conflict['uuid'],
				(string) $conflict['object_type'],
				null === $payload ? 'delete' : 'upsert',
				null === $payload ? array(
					'uuid' => $conflict['uuid'],
					'type' => $conflict['object_type'],
				) : $payload,
				true
			);
		} else {
			return new WP_Error( 'puente_conflict_resolution', __( 'Resolución no válida.', 'puente-sync' ), array( 'status' => 400 ) );
		}
		$table = Puente_Schema::conflicts_table();
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery
		$wpdb->update(
			$table,
			array(
				'status'      => 'local' === $resolution ? 'kept_local' : 'used_remote',
				'resolved_at' => current_time( 'mysql', true ),
			),
			array( 'id' => (int) $id )
		);
		Puente_Log::add( 'info', sprintf( /* translators: 1: title, 2: decision */ __( 'Conflicto «%1$s» resuelto: %2$s.', 'puente-sync' ), $conflict['label'], 'local' === $resolution ? __( 'conservar local', 'puente-sync' ) : __( 'usar remoto', 'puente-sync' ) ) );
		return true;
	}

	/**
	 * UUID pendientes de envío forzado.
	 *
	 * @return array<string, true>
	 */
	public static function forced() {
		$force = get_option( self::FORCE_OPTION, array() );
		return is_array( $force ) ? $force : array();
	}

	/**
	 * @param string[] $uuids UUID ya enviados.
	 */
	public static function clear_forced( array $uuids ) {
		$force = self::forced();
		foreach ( $uuids as $uuid ) {
			unset( $force[ $uuid ] );
		}
		update_option( self::FORCE_OPTION, $force, false );
	}
}
