<?php
/**
 * Sitios emparejados y claves de enlace.
 *
 * Flujo: el sitio real (accesible) genera una clave de enlace (URL + id +
 * secreto) que caduca a los 15 minutos y es de un solo uso. El estudio la pega,
 * la guarda y confirma el enlace con una petición firmada con ese secreto. El
 * estudio inicia siempre las conexiones.
 *
 * @package PuenteSync
 */

defined( 'ABSPATH' ) || exit;

/**
 * Pares.
 */
final class Puente_Peers {

	const OPTION        = 'puente_peers';
	const PENDING       = 'puente_pairing_pending';
	const KEY_PREFIX    = 'puente1.';
	const RATE_LIMIT    = 5;
	const RATE_WINDOW   = 600;

	/** @return array<string, array<string, mixed>> */
	public static function all() {
		$peers = get_option( self::OPTION, array() );
		return is_array( $peers ) ? $peers : array();
	}

	/**
	 * @param string $id Site id.
	 * @return array<string, mixed>|null
	 */
	public static function get( $id ) {
		$peers = self::all();
		return isset( $peers[ $id ] ) ? $peers[ $id ] : null;
	}

	/**
	 * @param array<string, mixed> $peer Par.
	 */
	public static function save( array $peer ) {
		$peers                = self::all();
		$peers[ $peer['id'] ] = $peer;
		update_option( self::OPTION, $peers, false );
	}

	/**
	 * Actualiza campos de un par.
	 *
	 * @param string $id     Site id.
	 * @param array  $fields Campos.
	 */
	public static function update( $id, array $fields ) {
		$peer = self::get( $id );
		if ( $peer ) {
			self::save( array_merge( $peer, $fields ) );
		}
	}

	/**
	 * @param string $id Site id.
	 */
	public static function delete( $id ) {
		$peers = self::all();
		unset( $peers[ $id ] );
		update_option( self::OPTION, $peers, false );
	}

	/**
	 * Secreto en claro de un par (o null).
	 *
	 * @param string $id Site id.
	 */
	public static function secret( $id ) {
		$peer = self::get( $id );
		if ( ! $peer ) {
			return null;
		}
		$secret = Puente_Crypto::decrypt_secret( (string) $peer['secret'] );
		return '' === $secret ? null : $secret;
	}

	/**
	 * Genera una clave de enlace nueva (invalida la anterior).
	 *
	 * @return array{key: string, expires: int}
	 */
	public static function create_pairing_key() {
		$secret  = bin2hex( random_bytes( 32 ) );
		$expires = time() + PUENTE_PAIRING_TTL;
		update_option(
			self::PENDING,
			array(
				'secret'  => Puente_Crypto::encrypt_secret( $secret ),
				'expires' => $expires,
			),
			false
		);
		$key = self::KEY_PREFIX . puente_base64url_encode(
			(string) wp_json_encode(
				array(
					'v'      => 1,
					'site'   => puente_site_id(),
					'url'    => home_url( '/' ),
					'rest'   => rest_url( 'puente/v1/' ),
					'name'   => get_bloginfo( 'name' ),
					'secret' => $secret,
					'exp'    => $expires,
				),
				JSON_UNESCAPED_SLASHES
			)
		);
		Puente_Log::add( 'info', __( 'Clave de enlace generada (caduca en 15 minutos).', 'puente-sync' ) );
		return array(
			'key'     => $key,
			'expires' => $expires,
		);
	}

	/**
	 * Secreto de la clave pendiente si sigue vigente.
	 */
	public static function pending_secret() {
		$pending = get_option( self::PENDING );
		if ( ! is_array( $pending ) || (int) $pending['expires'] < time() ) {
			return null;
		}
		$secret = Puente_Crypto::decrypt_secret( (string) $pending['secret'] );
		return '' === $secret ? null : $secret;
	}

	/** Invalida la clave pendiente (un solo uso). */
	public static function consume_pending() {
		delete_option( self::PENDING );
	}

	/**
	 * Decodifica y valida una clave de enlace.
	 *
	 * @param string $key Clave pegada por el usuario.
	 * @return array<string, mixed>|WP_Error
	 */
	public static function parse_key( $key ) {
		$key = trim( (string) $key );
		if ( 0 !== strpos( $key, self::KEY_PREFIX ) ) {
			return new WP_Error( 'puente_bad_key', __( 'La clave de enlace no tiene el formato correcto.', 'puente-sync' ) );
		}
		$json = puente_base64url_decode( substr( $key, strlen( self::KEY_PREFIX ) ) );
		$data = false === $json ? null : json_decode( $json, true );
		if (
			! is_array( $data ) || 1 !== (int) ( $data['v'] ?? 0 ) || ! puente_is_uuid( $data['site'] ?? '' )
			|| 1 !== preg_match( '/^[0-9a-f]{64}$/', (string) ( $data['secret'] ?? '' ) )
			|| ! puente_is_http_url( (string) ( $data['rest'] ?? '' ) )
		) {
			return new WP_Error( 'puente_bad_key', __( 'La clave de enlace está incompleta o dañada.', 'puente-sync' ) );
		}
		if ( (int) $data['exp'] < time() ) {
			return new WP_Error( 'puente_key_expired', __( 'La clave de enlace caducó. Genera una nueva en el otro sitio.', 'puente-sync' ) );
		}
		if ( $data['site'] === puente_site_id() ) {
			return new WP_Error( 'puente_self', __( 'No puedes enlazar un sitio consigo mismo.', 'puente-sync' ) );
		}
		return $data;
	}

	/**
	 * Lado del estudio: guarda el par y confirma el enlace en el otro sitio.
	 *
	 * @param string $key Clave de enlace.
	 * @return array<string, mixed>|WP_Error Par guardado.
	 */
	public static function pair_with_key( $key ) {
		$data = self::parse_key( $key );
		if ( is_wp_error( $data ) ) {
			return $data;
		}
		$peer = array(
			'id'            => $data['site'],
			'name'          => sanitize_text_field( (string) ( $data['name'] ?? '' ) ),
			'url'           => esc_url_raw( (string) ( $data['url'] ?? '' ) ),
			'rest'          => esc_url_raw( (string) $data['rest'] ),
			'secret'        => Puente_Crypto::encrypt_secret( (string) $data['secret'] ),
			'paired_at'     => time(),
			'initiator'     => true,
			'last_pull_seq' => 0,
			'last_push_seq' => 0,
			'last_sync'     => 0,
		);
		$previous = self::get( $peer['id'] );
		self::save( $peer );

		$response = Puente_Client::request(
			$peer,
			'POST',
			'pair/confirm',
			array(
				'site' => puente_site_id(),
				'url'  => home_url( '/' ),
				'rest' => rest_url( 'puente/v1/' ),
				'name' => get_bloginfo( 'name' ),
			)
		);
		if ( is_wp_error( $response ) ) {
			// Un intento fallido no puede romper un enlace que ya funcionaba.
			$previous ? self::save( $previous ) : self::delete( $peer['id'] );
			return $response;
		}
		Puente_Log::add( 'info', sprintf( /* translators: %s: site name */ __( 'Enlazado con «%s».', 'puente-sync' ), $peer['name'] ? $peer['name'] : $peer['url'] ) );
		return $peer;
	}

	/**
	 * Límite de intentos de emparejamiento: 5 cada 10 minutos por IP (REMOTE_ADDR).
	 *
	 * @return bool true si se superó el límite.
	 */
	public static function rate_limited() {
		$ip    = isset( $_SERVER['REMOTE_ADDR'] ) ? sanitize_text_field( wp_unslash( $_SERVER['REMOTE_ADDR'] ) ) : 'desconocida';
		$key   = 'puente_rl_' . md5( $ip );
		$count = (int) get_transient( $key );
		if ( $count >= self::RATE_LIMIT ) {
			return true;
		}
		set_transient( $key, $count + 1, self::RATE_WINDOW );
		return false;
	}
}
