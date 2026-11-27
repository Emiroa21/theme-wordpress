<?php
/**
 * Utilidades puras (sin estado) de Puente Sync.
 *
 * @package PuenteSync
 */

defined( 'ABSPATH' ) || exit;

/**
 * ¿Es un UUID v4 válido?
 *
 * @param mixed $value Valor a comprobar.
 */
function puente_is_uuid( $value ) {
	return is_string( $value ) && 1 === preg_match( '/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/', $value );
}

/**
 * URL http(s) con host. No se usa wp_http_validate_url() porque rechaza IP
 * locales y puertos no estándar, habituales entre un estudio local y un sitio de
 * pruebas; la autenticidad del otro extremo la garantiza la firma HMAC.
 *
 * @param string $url URL.
 */
function puente_is_http_url( $url ) {
	$parts = wp_parse_url( (string) $url );
	return is_array( $parts )
		&& in_array( strtolower( (string) ( $parts['scheme'] ?? '' ) ), array( 'http', 'https' ), true )
		&& ! empty( $parts['host'] )
		&& esc_url_raw( (string) $url ) === (string) $url;
}

/**
 * Ordena recursivamente las claves de los arrays asociativos para obtener una
 * representación canónica (mismo contenido → mismo JSON → mismo hash).
 *
 * @param mixed $value Valor.
 * @return mixed
 */
function puente_canonicalize( $value ) {
	if ( is_object( $value ) ) {
		$value = get_object_vars( $value );
	}
	if ( ! is_array( $value ) ) {
		return $value;
	}
	$is_list = array_keys( $value ) === range( 0, count( $value ) - 1 );
	if ( ! $is_list ) {
		ksort( $value, SORT_STRING );
	}
	foreach ( $value as $key => $item ) {
		$value[ $key ] = puente_canonicalize( $item );
	}
	return $value;
}

/**
 * JSON canónico (claves ordenadas, sin escapar barras ni Unicode).
 *
 * @param mixed $value Valor.
 */
function puente_canonical_json( $value ) {
	return (string) wp_json_encode( puente_canonicalize( $value ), JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE );
}

/**
 * Hash de contenido de una carga útil (SHA-256 del JSON canónico).
 *
 * @param array $payload Carga útil portable (sin IDs locales ni URLs del sitio).
 */
function puente_payload_hash( array $payload ) {
	unset( $payload['hash'] );
	return hash( 'sha256', puente_canonical_json( $payload ) );
}

/**
 * Codificación base64 apta para URL y para copiar/pegar.
 *
 * @param string $data Datos.
 */
function puente_base64url_encode( $data ) {
	return rtrim( strtr( base64_encode( $data ), '+/', '-_' ), '=' ); // phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.obfuscation_base64_encode
}

/**
 * @param string $data Datos codificados.
 * @return string|false
 */
function puente_base64url_decode( $data ) {
	$data = strtr( (string) $data, '-_', '+/' );
	$pad  = strlen( $data ) % 4;
	if ( $pad ) {
		$data .= str_repeat( '=', 4 - $pad );
	}
	return base64_decode( $data, true ); // phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.obfuscation_base64_decode
}

/**
 * Ajustes del plugin con valores por defecto.
 *
 * @return array{auto_push: bool, sync_templates: bool}
 */
function puente_settings() {
	$settings = get_option( 'puente_settings', array() );
	$settings = is_array( $settings ) ? $settings : array();
	return array(
		'auto_push'      => isset( $settings['auto_push'] ) ? (bool) $settings['auto_push'] : true,
		'sync_templates' => isset( $settings['sync_templates'] ) ? (bool) $settings['sync_templates'] : false,
	);
}

/**
 * Identificador (UUID) de este sitio.
 */
function puente_site_id() {
	$id = get_option( 'puente_site_id' );
	if ( ! puente_is_uuid( $id ) ) {
		$id = wp_generate_uuid4();
		update_option( 'puente_site_id', $id, false );
	}
	return $id;
}
