<?php
/**
 * Mini arnés de pruebas de Puente Sync. Se ejecuta dentro de WordPress (lo lanza
 * scripts/puente-tests.ts sobre un sitio temporal) y devuelve JSON tras el marcador.
 *
 * @package PuenteSync
 */

$puente_wp_root = getenv( 'STUDIO_WP_ROOT' ) ? getenv( 'STUDIO_WP_ROOT' ) : '/wordpress';
require_once $puente_wp_root . '/wp-load.php';

$GLOBALS['puente_test_results'] = array();

/**
 * @param string   $name Nombre de la prueba.
 * @param callable $fn   Cuerpo.
 */
function puente_test( $name, $fn ) {
	try {
		$fn();
		$GLOBALS['puente_test_results'][] = array(
			'name' => $name,
			'ok'   => true,
		);
	} catch ( Throwable $e ) {
		$GLOBALS['puente_test_results'][] = array(
			'name'  => $name,
			'ok'    => false,
			'error' => $e->getMessage() . ' @' . basename( $e->getFile() ) . ':' . $e->getLine(),
		);
	}
}

/**
 * @param bool   $condition Condición.
 * @param string $message   Mensaje si falla.
 */
function puente_assert( $condition, $message ) {
	if ( ! $condition ) {
		throw new Exception( $message );
	}
}

/**
 * @param mixed  $expected Esperado.
 * @param mixed  $actual   Obtenido.
 * @param string $message  Mensaje.
 */
function puente_assert_same( $expected, $actual, $message ) {
	if ( $expected !== $actual ) {
		throw new Exception( $message . ' — esperado ' . var_export( $expected, true ) . ', obtenido ' . var_export( $actual, true ) ); // phpcs:ignore WordPress.PHP.DevelopmentFunctions.error_log_var_export
	}
}

register_shutdown_function(
	static function () {
		echo "\n@@PUENTE_TESTS@@" . wp_json_encode( $GLOBALS['puente_test_results'] );
	}
);
