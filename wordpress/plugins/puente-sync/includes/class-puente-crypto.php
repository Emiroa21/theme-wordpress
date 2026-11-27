<?php
/**
 * Autenticación entre sitios: HMAC-SHA256 con secreto compartido.
 *
 * Cabeceras: X-Puente-Site, X-Puente-Timestamp, X-Puente-Nonce, X-Puente-Signature.
 * Se firma: MÉTODO \n ruta?consulta-ordenada \n marca-de-tiempo \n nonce \n sha256(cuerpo).
 * Ventana de ±300 s, nonces de un solo uso y comparación en tiempo constante.
 *
 * @package PuenteSync
 */

defined( 'ABSPATH' ) || exit;

/**
 * Criptografía.
 */
final class Puente_Crypto {

	/**
	 * Ruta canónica: ruta REST + consulta ordenada (sin vacíos).
	 *
	 * @param string $route Ruta REST, p. ej. /puente/v1/changes.
	 * @param array  $query Parámetros de consulta.
	 */
	public static function canonical_route( $route, array $query = array() ) {
		$query = array_filter(
			$query,
			static function ( $value ) {
				return null !== $value && '' !== $value;
			}
		);
		ksort( $query, SORT_STRING );
		return '/' . ltrim( (string) $route, '/' ) . ( $query ? '?' . http_build_query( $query, '', '&', PHP_QUERY_RFC3986 ) : '' );
	}

	/**
	 * Firma de una petición.
	 *
	 * @param string $secret Secreto compartido.
	 * @param string $method Método HTTP.
	 * @param string $route  Ruta canónica.
	 * @param int    $time   Marca de tiempo Unix.
	 * @param string $nonce  Nonce aleatorio.
	 * @param string $body   Cuerpo crudo.
	 */
	public static function sign( $secret, $method, $route, $time, $nonce, $body ) {
		$message = strtoupper( (string) $method ) . "\n" . $route . "\n" . (int) $time . "\n" . $nonce . "\n" . hash( 'sha256', (string) $body );
		return hash_hmac( 'sha256', $message, (string) $secret );
	}

	/**
	 * Cabeceras firmadas para una petición saliente.
	 *
	 * @param string $site_id Este sitio.
	 * @param string $secret  Secreto compartido.
	 * @param string $method  Método.
	 * @param string $route   Ruta canónica.
	 * @param string $body    Cuerpo crudo.
	 * @return array<string, string>
	 */
	public static function headers( $site_id, $secret, $method, $route, $body ) {
		$time  = time();
		$nonce = bin2hex( random_bytes( 16 ) );
		return array(
			'X-Puente-Site'      => $site_id,
			'X-Puente-Timestamp' => (string) $time,
			'X-Puente-Nonce'     => $nonce,
			'X-Puente-Signature' => self::sign( $secret, $method, $route, $time, $nonce, $body ),
		);
	}

	/**
	 * Verifica una petición entrante.
	 *
	 * @param WP_REST_Request $request    Petición.
	 * @param callable        $secret_for Devuelve el secreto para un site_id, o null.
	 * @return string|WP_Error site_id verificado.
	 */
	public static function verify( $request, $secret_for ) {
		$site  = (string) $request->get_header( 'x_puente_site' );
		$time  = (int) $request->get_header( 'x_puente_timestamp' );
		$nonce = (string) $request->get_header( 'x_puente_nonce' );
		$sig   = (string) $request->get_header( 'x_puente_signature' );

		if ( ! puente_is_uuid( $site ) || $time <= 0 || 1 !== preg_match( '/^[0-9a-f]{32}$/', $nonce ) || 1 !== preg_match( '/^[0-9a-f]{64}$/', $sig ) ) {
			return new WP_Error( 'puente_unsigned', __( 'Petición sin firma válida.', 'puente-sync' ), array( 'status' => 401 ) );
		}
		if ( abs( time() - $time ) > PUENTE_SIGNATURE_WINDOW ) {
			return new WP_Error( 'puente_expired', __( 'La firma está fuera de la ventana de ±300 s. Revisa la hora de ambos servidores.', 'puente-sync' ), array( 'status' => 401 ) );
		}
		$secret = call_user_func( $secret_for, $site );
		if ( ! is_string( $secret ) || '' === $secret ) {
			return new WP_Error( 'puente_unknown_site', __( 'Sitio no emparejado.', 'puente-sync' ), array( 'status' => 401 ) );
		}
		$route    = self::canonical_route( $request->get_route(), $request->get_query_params() );
		$expected = self::sign( $secret, $request->get_method(), $route, $time, $nonce, $request->get_body() );
		if ( ! hash_equals( $expected, $sig ) ) {
			return new WP_Error( 'puente_bad_signature', __( 'Firma incorrecta.', 'puente-sync' ), array( 'status' => 401 ) );
		}
		// Nonce de un solo uso (se guarda solo tras verificar la firma).
		$key = 'puente_n_' . md5( $site . $nonce );
		if ( false !== get_transient( $key ) ) {
			return new WP_Error( 'puente_replay', __( 'Petición repetida (nonce ya usado).', 'puente-sync' ), array( 'status' => 401 ) );
		}
		set_transient( $key, 1, 2 * PUENTE_SIGNATURE_WINDOW + 60 );
		return $site;
	}

	/**
	 * Firma de un documento (lotes sin red).
	 *
	 * @param string $secret Secreto.
	 * @param array  $body   Documento.
	 */
	public static function sign_document( $secret, array $body ) {
		return hash_hmac( 'sha256', puente_canonical_json( $body ), (string) $secret );
	}

	/** Clave de cifrado local derivada de las sales de WordPress. */
	private static function local_key() {
		return hash( 'sha256', wp_salt( 'auth' ) . '|puente-sync', true );
	}

	/**
	 * Cifra el secreto si hay OpenSSL (AES-256-GCM); si no, lo guarda tal cual marcado.
	 *
	 * @param string $secret Secreto en claro.
	 */
	public static function encrypt_secret( $secret ) {
		if ( ! function_exists( 'openssl_encrypt' ) ) {
			return 'plain:' . $secret;
		}
		$iv     = random_bytes( 12 );
		$tag    = '';
		$cipher = openssl_encrypt( $secret, 'aes-256-gcm', self::local_key(), OPENSSL_RAW_DATA, $iv, $tag );
		if ( false === $cipher ) {
			return 'plain:' . $secret;
		}
		return 'gcm:' . base64_encode( $iv . $tag . $cipher ); // phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.obfuscation_base64_encode
	}

	/**
	 * @param string $stored Valor guardado.
	 * @return string Secreto en claro ('' si no se puede descifrar).
	 */
	public static function decrypt_secret( $stored ) {
		$stored = (string) $stored;
		if ( 0 === strpos( $stored, 'plain:' ) ) {
			return substr( $stored, 6 );
		}
		if ( 0 !== strpos( $stored, 'gcm:' ) || ! function_exists( 'openssl_decrypt' ) ) {
			return '';
		}
		$raw = base64_decode( substr( $stored, 4 ), true ); // phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.obfuscation_base64_decode
		if ( false === $raw || strlen( $raw ) < 29 ) {
			return '';
		}
		$plain = openssl_decrypt( substr( $raw, 28 ), 'aes-256-gcm', self::local_key(), OPENSSL_RAW_DATA, substr( $raw, 0, 12 ), substr( $raw, 12, 16 ) );
		return false === $plain ? '' : $plain;
	}
}
