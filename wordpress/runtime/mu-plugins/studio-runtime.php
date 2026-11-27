<?php
/**
 * Plugin Name: Studio Runtime (plataforma)
 * Description: Ajustes del entorno del estudio. Lo carga el runtime desde /internal; no se exporta ni se copia al sitio.
 * Version: 0.1.0
 *
 * @package StudioRuntime
 */

defined( 'ABSPATH' ) || exit;

/*
 * Bloquea las peticiones HTTP del sitio hacia sí mismo (loopback). Hay una sola
 * instancia PHP detrás de una cola serializada: una petición al propio sitio
 * esperaría a la que la originó y se bloquearía hasta agotar el tiempo.
 */
add_filter(
	'pre_http_request',
	static function ( $preempt, $args, $url ) {
		$site = wp_parse_url( home_url() );
		$dest = wp_parse_url( (string) $url );
		if ( ! is_array( $site ) || ! is_array( $dest ) || empty( $dest['host'] ) ) {
			return $preempt;
		}
		$default_port = static function ( array $parts ): int {
			return isset( $parts['port'] ) ? (int) $parts['port'] : ( ( $parts['scheme'] ?? 'http' ) === 'https' ? 443 : 80 );
		};
		$same_host = strtolower( $dest['host'] ) === strtolower( (string) ( $site['host'] ?? '' ) );
		if ( $same_host && $default_port( $dest ) === $default_port( $site ) ) {
			return new WP_Error(
				'studio_loopback_blocked',
				__( 'El estudio no permite peticiones del sitio a sí mismo (una sola instancia PHP).', 'default' )
			);
		}
		return $preempt;
	},
	10,
	3
);

// Sin SMTP en el estudio: el envío falla de forma explícita, nunca se finge éxito.
add_filter(
	'pre_wp_mail',
	static function ( $short_circuit ) {
		return null === $short_circuit ? false : $short_circuit;
	}
);

// Sin actualizaciones automáticas en segundo plano (la red saliente no está garantizada).
add_filter( 'automatic_updater_disabled', '__return_true' );
