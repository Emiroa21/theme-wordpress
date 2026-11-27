<?php
/**
 * Peticiones salientes firmadas al otro sitio.
 *
 * @package PuenteSync
 */

defined( 'ABSPATH' ) || exit;

/**
 * Cliente HTTP.
 */
final class Puente_Client {

	/**
	 * @param array      $peer   Par (rest, id, secret).
	 * @param string     $method GET|POST.
	 * @param string     $path   Ruta relativa a puente/v1 (p. ej. «changes»).
	 * @param array|null $body   Cuerpo JSON.
	 * @param array      $query  Consulta.
	 * @return array|WP_Error Cuerpo decodificado.
	 */
	public static function request( array $peer, $method, $path, $body = null, array $query = array() ) {
		$secret = Puente_Crypto::decrypt_secret( (string) $peer['secret'] );
		if ( '' === $secret ) {
			return new WP_Error( 'puente_secret', __( 'No se pudo leer el secreto del enlace. Vuelve a enlazar los sitios.', 'puente-sync' ) );
		}
		$route = Puente_Crypto::canonical_route( '/puente/v1/' . ltrim( $path, '/' ), $query );
		$raw   = null === $body ? '' : (string) wp_json_encode( $body, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE );

		$base = (string) $peer['rest'];
		$url  = ( false !== strpos( $base, '?' ) ? rtrim( $base, '/' ) . '/' : trailingslashit( $base ) ) . ltrim( $path, '/' );
		if ( $query ) {
			$url .= ( false !== strpos( $url, '?' ) ? '&' : '?' ) . http_build_query( $query, '', '&', PHP_QUERY_RFC3986 );
		}

		$headers = Puente_Crypto::headers( puente_site_id(), $secret, $method, $route, $raw );
		if ( null !== $body ) {
			$headers['Content-Type'] = 'application/json';
		}
		$response = wp_remote_request(
			$url,
			array(
				'method'      => strtoupper( $method ),
				'headers'     => $headers,
				'body'        => null === $body ? null : $raw,
				'timeout'     => 120,
				'redirection' => 0,
			)
		);
		if ( is_wp_error( $response ) ) {
			return new WP_Error( 'puente_http', sprintf( /* translators: %s: error */ __( 'No se pudo contactar con el otro sitio: %s', 'puente-sync' ), $response->get_error_message() ) );
		}
		$code    = (int) wp_remote_retrieve_response_code( $response );
		$decoded = json_decode( (string) wp_remote_retrieve_body( $response ), true );
		if ( $code < 200 || $code >= 300 ) {
			$message = is_array( $decoded ) && isset( $decoded['message'] ) ? (string) $decoded['message'] : sprintf( 'HTTP %d', $code );
			return new WP_Error( is_array( $decoded ) && isset( $decoded['code'] ) ? (string) $decoded['code'] : 'puente_remote', $message, array( 'status' => $code ) );
		}
		return is_array( $decoded ) ? $decoded : array();
	}
}
