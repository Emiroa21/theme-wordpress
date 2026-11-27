<?php
/**
 * Utilidades comunes de los scripts internos del runtime.
 *
 * Estos scripts solo los ejecuta el runtime de Node (cola serializada) desde
 * /internal/studio/runtime, fuera de la raíz pública de WordPress. Reciben sus
 * argumentos en la variable de entorno STUDIO_ARGS (JSON) y devuelven un único
 * resultado JSON tras el marcador STUDIO_RESULT_MARKER.
 *
 * @package StudioRuntime
 */

declare(strict_types=1);

const STUDIO_RESULT_MARKER = '@@STUDIO_RESULT@@';

/**
 * Argumentos del script (objeto JSON en STUDIO_ARGS).
 *
 * @return array<string, mixed>
 */
function studio_runtime_args(): array {
	$raw = getenv( 'STUDIO_ARGS' );
	if ( false === $raw || '' === $raw ) {
		return array();
	}
	$args = json_decode( $raw, true, 64, JSON_THROW_ON_ERROR );
	return is_array( $args ) ? $args : array();
}

/**
 * Emite el resultado y termina. Siempre sale con código 0; el éxito lo indica `ok`.
 *
 * @param array<string, mixed> $data Datos del resultado.
 */
function studio_runtime_emit( array $data ): void {
	echo "\n" . STUDIO_RESULT_MARKER . json_encode( $data, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_PARTIAL_OUTPUT_ON_ERROR );
	exit( 0 );
}

/**
 * @param array<string, mixed> $data Datos del resultado.
 */
function studio_runtime_finish( array $data = array() ): void {
	studio_runtime_emit( array( 'ok' => true ) + $data );
}

/**
 * @param string $message Mensaje en español para el usuario.
 * @param string $code    Código de error de la API (p. ej. CIRCULAR_REFERENCE), opcional.
 */
function studio_runtime_fail( string $message, string $code = '' ): void {
	studio_runtime_emit(
		array(
			'ok'    => false,
			'error' => $message,
			'code'  => $code,
		)
	);
}

/** Carga WordPress completo (wp-load.php) sin atender una petición HTTP. */
function studio_runtime_load_wordpress(): void {
	$root = getenv( 'STUDIO_WP_ROOT' );
	$root = ( false === $root || '' === $root ) ? '/wordpress' : rtrim( $root, '/' );
	if ( ! is_file( $root . '/wp-load.php' ) ) {
		studio_runtime_fail( 'No se encontró wp-load.php en ' . $root );
	}
	require_once $root . '/wp-load.php';
}

set_exception_handler(
	static function ( Throwable $error ): void {
		studio_runtime_fail( get_class( $error ) . ': ' . $error->getMessage() );
	}
);
