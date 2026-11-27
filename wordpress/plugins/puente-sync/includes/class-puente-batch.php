<?php
/**
 * Lotes sin red: exportar los cambios pendientes a un .json firmado (HMAC con el
 * secreto del enlace) e importarlo en el otro sitio.
 *
 * @package PuenteSync
 */

defined( 'ABSPATH' ) || exit;

/**
 * Lotes.
 */
final class Puente_Batch {

	const KIND      = 'puente-batch';
	const MAX_MEDIA = 104857600; // 100 MiB de medios por lote.
	const MAX_AGE   = 30 * DAY_IN_SECONDS;

	/**
	 * Construye el lote para un par.
	 *
	 * @param string $peer_id Par destinatario.
	 * @return array{body: array, signature: string}|WP_Error
	 */
	public static function export( $peer_id ) {
		$peer   = Puente_Peers::get( $peer_id );
		$secret = Puente_Peers::secret( $peer_id );
		if ( ! $peer || null === $secret ) {
			return new WP_Error( 'puente_peer', __( 'Sitio no emparejado.', 'puente-sync' ) );
		}
		$items = array();
		$media = 0;
		$since = (int) $peer['last_push_seq'];
		$guard = 0;
		do {
			$changes = Puente_Journal::since( $since, 100 );
			foreach ( $changes as $change ) {
				$since = max( $since, (int) $change['seq'] );
				$item  = Puente_Journal::to_item( $change );
				if ( null === $item ) {
					continue;
				}
				if ( 'attachment' === $item['type'] && 'upsert' === $item['action'] ) {
					$id   = Puente_Identity::find_post( $item['uuid'] );
					$file = $id ? Puente_Media::local_file( $id ) : null;
					if ( $file ) {
						$media += (int) filesize( $file );
						if ( $media > self::MAX_MEDIA ) {
							return new WP_Error( 'puente_batch_size', __( 'El lote supera 100 MiB de medios. Usa la sincronización por red o exporta en varias veces.', 'puente-sync' ) );
						}
						$item['file'] = base64_encode( (string) file_get_contents( $file ) ); // phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.obfuscation_base64_encode,WordPress.WP.AlternativeFunctions.file_get_contents_file_get_contents
					}
				}
				$items[] = $item;
			}
		} while ( count( $changes ) >= 100 && ++$guard < 1000 );

		$body = array(
			'kind'    => self::KIND,
			'v'       => 1,
			'from'    => puente_site_id(),
			'to'      => $peer_id,
			'created' => time(),
			'items'   => $items,
		);
		return array(
			'body'      => $body,
			'signature' => Puente_Crypto::sign_document( $secret, $body ),
		);
	}

	/**
	 * Verifica e importa un lote.
	 *
	 * @param string $json Contenido del archivo.
	 * @return array{applied:int, unchanged:int, conflicts:int, errors:string[]}|WP_Error
	 */
	public static function import( $json ) {
		$document = json_decode( (string) $json, true );
		$body     = is_array( $document ) && isset( $document['body'] ) && is_array( $document['body'] ) ? $document['body'] : null;
		if ( null === $body || ( $body['kind'] ?? '' ) !== self::KIND || 1 !== (int) ( $body['v'] ?? 0 ) || ! is_array( $body['items'] ?? null ) ) {
			return new WP_Error( 'puente_batch_format', __( 'El archivo no es un lote de Puente Sync.', 'puente-sync' ), array( 'status' => 400 ) );
		}
		if ( ( $body['to'] ?? '' ) !== puente_site_id() ) {
			return new WP_Error( 'puente_batch_target', __( 'Este lote es para otro sitio.', 'puente-sync' ), array( 'status' => 400 ) );
		}
		$from   = (string) ( $body['from'] ?? '' );
		$secret = Puente_Peers::secret( $from );
		if ( null === $secret ) {
			return new WP_Error( 'puente_batch_peer', __( 'El lote viene de un sitio no emparejado.', 'puente-sync' ), array( 'status' => 403 ) );
		}
		if ( ! hash_equals( Puente_Crypto::sign_document( $secret, $body ), (string) ( $document['signature'] ?? '' ) ) ) {
			return new WP_Error( 'puente_batch_signature', __( 'La firma del lote no es válida: el archivo se modificó o no corresponde a este enlace.', 'puente-sync' ), array( 'status' => 403 ) );
		}
		if ( time() - (int) $body['created'] > self::MAX_AGE ) {
			return new WP_Error( 'puente_batch_old', __( 'El lote tiene más de 30 días. Genera uno nuevo.', 'puente-sync' ), array( 'status' => 400 ) );
		}

		$summary = array(
			'applied'   => 0,
			'unchanged' => 0,
			'conflicts' => 0,
			'errors'    => array(),
		);
		$items   = $body['items'];
		usort(
			$items,
			static function ( $a, $b ) {
				$rank = array(
					'term'       => 0,
					'attachment' => 1,
					'post'       => 2,
				);
				return ( $rank[ $a['type'] ?? '' ] ?? 3 ) <=> ( $rank[ $b['type'] ?? '' ] ?? 3 );
			}
		);
		$retry = array();
		foreach ( $items as $item ) {
			if ( isset( $item['file'] ) && is_array( $item['payload'] ?? null ) ) {
				$bytes = base64_decode( (string) $item['file'], true ); // phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.obfuscation_base64_decode
				$sha   = (string) $item['payload']['sha256'];
				if ( false === $bytes || ! hash_equals( $sha, hash( 'sha256', $bytes ) ) ) {
					$summary['errors'][] = __( 'Un archivo del lote no supera la verificación SHA-256.', 'puente-sync' );
					continue;
				}
				if ( ! Puente_Media::is_staged( $sha ) ) {
					file_put_contents( Puente_Media::staged_path( $sha ), $bytes ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_file_put_contents
				}
				unset( $item['file'] );
			}
			$result = Puente_Applier::apply( $item );
			if ( 'applied' === $result['status'] ) {
				++$summary['applied'];
			} elseif ( 'unchanged' === $result['status'] ) {
				++$summary['unchanged'];
			} elseif ( 'conflict' === $result['status'] ) {
				++$summary['conflicts'];
				Puente_Conflicts::record( $from, $item['uuid'], $item['type'], $result['local'] ?? null, $item['payload'] ?? null );
			} else {
				$summary['errors'][] = (string) ( $result['message'] ?? '' );
			}
			if ( ! empty( $result['unresolved'] ) ) {
				$retry[] = $item;
			}
		}
		foreach ( $retry as $item ) {
			Puente_Applier::apply( $item, true );
		}
		Puente_Log::add( 'info', sprintf( /* translators: 1: applied, 2: conflicts */ __( 'Lote importado: %1$d aplicados, %2$d conflictos.', 'puente-sync' ), $summary['applied'], $summary['conflicts'] ) );
		return $summary;
	}
}
