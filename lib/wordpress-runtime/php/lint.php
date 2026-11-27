<?php
/**
 * Comprobación de sintaxis PHP sin ejecutar el código: token_get_all() con
 * TOKEN_PARSE lanza ParseError ante cualquier error de sintaxis.
 *
 * Entrada: STUDIO_LINT_FILES (JSON con rutas del sistema de archivos virtual).
 * Salida: JSON con un resultado por archivo tras el marcador.
 *
 * Lo usa wp:check y la validación del editor; nunca carga WordPress ni SQLite.
 *
 * @package StudioRuntime
 */

declare(strict_types=1);

$studio_files   = json_decode( (string) getenv( 'STUDIO_LINT_FILES' ), true );
$studio_results = array();

foreach ( is_array( $studio_files ) ? $studio_files : array() as $studio_file ) {
	$studio_source = @file_get_contents( (string) $studio_file );
	if ( false === $studio_source ) {
		$studio_results[] = array(
			'file'    => $studio_file,
			'ok'      => false,
			'line'    => 1,
			'message' => 'No se pudo leer el archivo.',
		);
		continue;
	}
	try {
		token_get_all( $studio_source, TOKEN_PARSE );
		$studio_results[] = array(
			'file' => $studio_file,
			'ok'   => true,
		);
	} catch ( ParseError $studio_error ) {
		$studio_results[] = array(
			'file'    => $studio_file,
			'ok'      => false,
			'line'    => $studio_error->getLine(),
			'message' => $studio_error->getMessage(),
		);
	}
}

echo "\n@@STUDIO_RESULT@@" . json_encode( $studio_results, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE );
