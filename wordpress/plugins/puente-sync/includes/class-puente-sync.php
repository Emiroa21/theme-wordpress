<?php
/**
 * Motor de sincronización (lado del estudio, que inicia siempre las conexiones).
 *
 * «Sincronizar ahora» = recoger (pull) los cambios del otro sitio y después
 * enviar (push) los propios. Los medios viajan antes que los elementos que los
 * usan. Las referencias que todavía no existen se resuelven en una segunda pasada.
 *
 * @package PuenteSync
 */

defined( 'ABSPATH' ) || exit;

/**
 * Sincronización.
 */
final class Puente_Sync {

	const BATCH = 25;

	/** Orden de aplicación: términos, adjuntos y después entradas. */
	private static function sort_items( array $items ) {
		$rank = array(
			'term'       => 0,
			'attachment' => 1,
			'post'       => 2,
		);
		usort(
			$items,
			static function ( $a, $b ) use ( $rank ) {
				return ( $rank[ $a['type'] ] ?? 3 ) <=> ( $rank[ $b['type'] ] ?? 3 ) ?: (int) $a['seq'] <=> (int) $b['seq'];
			}
		);
		return $items;
	}

	/**
	 * Recoge y aplica los cambios del otro sitio.
	 *
	 * @param string $peer_id Par.
	 * @return array{applied:int, unchanged:int, conflicts:int, errors:string[]}|WP_Error
	 */
	public static function pull( $peer_id ) {
		$summary = array(
			'applied'   => 0,
			'unchanged' => 0,
			'conflicts' => 0,
			'errors'    => array(),
		);
		$guard   = 0;
		do {
			$peer = Puente_Peers::get( $peer_id );
			if ( ! $peer ) {
				return new WP_Error( 'puente_peer', __( 'Sitio no emparejado.', 'puente-sync' ) );
			}
			$page = Puente_Client::request(
				$peer,
				'GET',
				'changes',
				null,
				array(
					'since' => (int) $peer['last_pull_seq'],
					'limit' => self::BATCH,
				)
			);
			if ( is_wp_error( $page ) ) {
				return $page;
			}
			$items  = self::sort_items( (array) ( $page['items'] ?? array() ) );
			$cursor = (int) ( $page['cursor'] ?? 0 );
			if ( ! $items ) {
				if ( $cursor > (int) $peer['last_pull_seq'] ) {
					Puente_Peers::update( $peer_id, array( 'last_pull_seq' => $cursor ) );
				}
				if ( empty( $page['more'] ) ) {
					break;
				}
				continue;
			}
			$retry = array();
			foreach ( $items as $item ) {
				if ( 'attachment' === $item['type'] && 'upsert' === $item['action'] && is_array( $item['payload'] ) ) {
					$download = Puente_Media::download( $peer, $item['payload'] );
					if ( is_wp_error( $download ) ) {
						$summary['errors'][] = $download->get_error_message();
						continue;
					}
				}
				$result = Puente_Applier::apply( $item );
				self::tally( $summary, $result, $peer_id, $item );
				if ( ! empty( $result['unresolved'] ) ) {
					$retry[] = $item;
				}
			}
			foreach ( $retry as $item ) {
				Puente_Applier::apply( $item, true );
			}
			$max = max( $cursor, max( array_map( 'intval', wp_list_pluck( $items, 'seq' ) ) ) );
			Puente_Peers::update( $peer_id, array( 'last_pull_seq' => max( (int) $peer['last_pull_seq'], $max ) ) );
		} while ( ! empty( $page['more'] ) && ++$guard < 200 );
		return $summary;
	}

	/**
	 * @param array  $summary Resumen (por referencia).
	 * @param array  $result  Resultado de Puente_Applier::apply().
	 * @param string $peer_id Par.
	 * @param array  $item    Elemento remoto.
	 */
	private static function tally( array &$summary, array $result, $peer_id, array $item ) {
		switch ( $result['status'] ) {
			case 'applied':
				++$summary['applied'];
				break;
			case 'unchanged':
				++$summary['unchanged'];
				break;
			case 'conflict':
				++$summary['conflicts'];
				Puente_Conflicts::record( $peer_id, $item['uuid'], $item['type'], $result['local'] ?? null, $item['payload'] );
				break;
			default:
				$summary['errors'][] = ( $result['message'] ?? __( 'Error desconocido.', 'puente-sync' ) ) . ' (' . $item['uuid'] . ')';
		}
	}

	/**
	 * Envía al otro sitio los cambios locales pendientes.
	 *
	 * @param string $peer_id Par.
	 * @return array{applied:int, unchanged:int, conflicts:int, errors:string[]}|WP_Error
	 */
	public static function push( $peer_id ) {
		$summary = array(
			'applied'   => 0,
			'unchanged' => 0,
			'conflicts' => 0,
			'errors'    => array(),
		);
		$guard   = 0;
		do {
			$peer    = Puente_Peers::get( $peer_id );
			if ( ! $peer ) {
				return new WP_Error( 'puente_peer', __( 'Sitio no emparejado.', 'puente-sync' ) );
			}
			$changes = Puente_Journal::since( (int) $peer['last_push_seq'], self::BATCH );
			if ( ! $changes ) {
				break;
			}
			$forced = Puente_Conflicts::forced();
			$items  = array();
			foreach ( $changes as $change ) {
				$item = Puente_Journal::to_item( $change );
				if ( null === $item ) {
					continue;
				}
				if ( 'attachment' === $item['type'] && 'upsert' === $item['action'] && ! empty( $item['payload']['sha256'] ) ) {
					$upload = Puente_Media::upload( $peer, $item['payload'] );
					if ( is_wp_error( $upload ) ) {
						$summary['errors'][] = $upload->get_error_message();
						continue;
					}
				}
				$item['force'] = isset( $forced[ $item['uuid'] ] );
				$items[]       = $item;
			}
			$max = max( array_map( 'intval', wp_list_pluck( $changes, 'seq' ) ) );
			if ( $items ) {
				$response = Puente_Client::request( $peer, 'POST', 'apply', array( 'items' => self::sort_items( $items ) ) );
				if ( is_wp_error( $response ) ) {
					return $response;
				}
				$by_uuid = array();
				foreach ( $items as $item ) {
					$by_uuid[ $item['uuid'] ] = $item;
				}
				$sent = array();
				foreach ( (array) ( $response['results'] ?? array() ) as $result ) {
					$uuid = (string) ( $result['uuid'] ?? '' );
					if ( ! isset( $by_uuid[ $uuid ] ) ) {
						continue;
					}
					$item = $by_uuid[ $uuid ];
					if ( in_array( $result['status'], array( 'applied', 'unchanged' ), true ) ) {
						$sent[] = $uuid;
						self::mark_synced( $item );
					}
					if ( 'conflict' === $result['status'] ) {
						++$summary['conflicts'];
						Puente_Conflicts::record( $peer_id, $uuid, $item['type'], $item['payload'], $result['remote'] ?? null );
					} elseif ( 'applied' === $result['status'] ) {
						++$summary['applied'];
					} elseif ( 'unchanged' === $result['status'] ) {
						++$summary['unchanged'];
					} else {
						$summary['errors'][] = ( $result['message'] ?? __( 'Error desconocido.', 'puente-sync' ) ) . ' (' . $uuid . ')';
					}
				}
				Puente_Conflicts::clear_forced( $sent );
			}
			Puente_Peers::update( $peer_id, array( 'last_push_seq' => max( (int) $peer['last_push_seq'], $max ) ) );
		} while ( count( $changes ) >= self::BATCH && ++$guard < 200 );
		return $summary;
	}

	/**
	 * Tras un envío correcto, la versión local queda como sincronizada.
	 *
	 * @param array $item Elemento enviado.
	 */
	private static function mark_synced( array $item ) {
		if ( 'upsert' !== $item['action'] ) {
			return;
		}
		$id = 'term' === $item['type'] ? Puente_Identity::find_term( $item['uuid'] ) : Puente_Identity::find_post( $item['uuid'] );
		if ( $id ) {
			Puente_Identity::set_synced_hash( $item['type'], $id, (string) $item['hash'] );
		}
	}

	/**
	 * «Sincronizar ahora»: recoger y luego enviar.
	 *
	 * @param string $peer_id Par.
	 * @return array{pull: array|WP_Error, push: array|WP_Error}
	 */
	public static function sync_now( $peer_id ) {
		$pull = self::pull( $peer_id );
		$push = is_wp_error( $pull ) ? $pull : self::push( $peer_id );
		Puente_Peers::update( $peer_id, array( 'last_sync' => time() ) );
		self::log_summary( $pull, $push );
		return array(
			'pull' => $pull,
			'push' => $push,
		);
	}

	/**
	 * @param array|WP_Error $pull Resultado de pull.
	 * @param array|WP_Error $push Resultado de push.
	 */
	private static function log_summary( $pull, $push ) {
		foreach ( array( __( 'Recibidos', 'puente-sync' ) => $pull, __( 'Enviados', 'puente-sync' ) => $push ) as $label => $result ) {
			if ( is_wp_error( $result ) ) {
				Puente_Log::add( 'error', $label . ': ' . $result->get_error_message() );
				continue;
			}
			Puente_Log::add(
				$result['errors'] ? 'warning' : 'info',
				sprintf(
					/* translators: 1: label, 2: applied, 3: unchanged, 4: conflicts, 5: errors */
					__( '%1$s: %2$d aplicados, %3$d sin cambios, %4$d conflictos, %5$d errores.', 'puente-sync' ),
					$label,
					$result['applied'],
					$result['unchanged'],
					$result['conflicts'],
					count( $result['errors'] )
				)
			);
		}
	}

	/**
	 * Envío automático al publicar (solo si este sitio inició el enlace).
	 * Nunca interrumpe la petición del usuario: los errores van al registro.
	 */
	public static function push_all_quietly() {
		foreach ( Puente_Peers::all() as $peer ) {
			if ( empty( $peer['initiator'] ) ) {
				continue;
			}
			$result = self::push( (string) $peer['id'] );
			if ( is_wp_error( $result ) ) {
				Puente_Log::add( 'error', __( 'Envío automático: ', 'puente-sync' ) . $result->get_error_message() );
			} elseif ( $result['applied'] || $result['conflicts'] || $result['errors'] ) {
				self::log_summary( array( 'applied' => 0, 'unchanged' => 0, 'conflicts' => 0, 'errors' => array() ), $result );
			}
		}
	}
}
