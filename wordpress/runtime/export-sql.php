<?php
/**
 * Volcado SQL de la base del estudio para MySQL 8.4 / MariaDB 10.11.
 *
 * Usa SHOW CREATE TABLE de la capa SQLite (tipos e índices MySQL originales) y
 * escribe un INSERT por lote, una sentencia por línea, en un archivo .partial
 * de la carpeta de trabajo del estudio. Si se supera `maxBytes`, borra el parcial
 * y falla con EXPORT_SPACE_LIMIT. Node renombra el parcial solo si todo fue bien.
 *
 * Se carga con import-studio-sql.php en una base vacía.
 *
 * @package StudioRuntime
 */

declare(strict_types=1);

require __DIR__ . '/lib/bootstrap.php';

studio_runtime_load_wordpress();

const STUDIO_SQL_BATCH = 500;

/** Cita un valor como literal de cadena MySQL (o NULL). */
function studio_sql_quote( $value ): string {
	if ( null === $value ) {
		return 'NULL';
	}
	return "'" . strtr(
		(string) $value,
		array(
			'\\'   => '\\\\',
			"\0"   => '\\0',
			"\n"   => '\\n',
			"\r"   => '\\r',
			"'"    => "\\'",
			'"'    => '\\"',
			"\x1a" => '\\Z',
		)
	) . "'";
}

function studio_sql_identifier( string $name ): string {
	return '`' . str_replace( '`', '``', $name ) . '`';
}

$studio_args   = studio_runtime_args();
$studio_file   = (string) ( $studio_args['file'] ?? '' );
$studio_target = ( $studio_args['target'] ?? 'mysql84' ) === 'mariadb1011' ? 'mariadb1011' : 'mysql84';
$studio_max    = (int) ( $studio_args['maxBytes'] ?? 0 );

if ( 1 !== preg_match( '/^[a-f0-9-]{36}\.sql\.partial$/', $studio_file ) ) {
	studio_runtime_fail( 'Nombre de archivo de volcado inválido.', 'BAD_REQUEST' );
}
if ( $studio_max <= 0 ) {
	studio_runtime_fail( 'Límite de tamaño inválido.', 'BAD_REQUEST' );
}

$studio_path = '/internal/studio/tmp/' . $studio_file;
// phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_fopen
$studio_fh = fopen( $studio_path, 'xb' );
if ( false === $studio_fh ) {
	studio_runtime_fail( 'No se pudo crear el archivo de volcado.', 'EXPORT_FAILED' );
}

$studio_written = 0;
/** Escribe en el volcado controlando el límite de tamaño. */
$studio_write = static function ( string $chunk ) use ( $studio_fh, $studio_path, $studio_max, &$studio_written ): void {
	$studio_written += strlen( $chunk );
	if ( $studio_written > $studio_max ) {
		fclose( $studio_fh ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_fclose
		@unlink( $studio_path ); // phpcs:ignore WordPress.PHP.NoSilencedErrors.Discouraged
		studio_runtime_fail( 'El volcado SQL supera el límite de espacio de exportación.', 'EXPORT_SPACE_LIMIT' );
	}
	if ( false === fwrite( $studio_fh, $chunk ) ) { // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_fwrite
		fclose( $studio_fh ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_fclose
		@unlink( $studio_path ); // phpcs:ignore WordPress.PHP.NoSilencedErrors.Discouraged
		studio_runtime_fail( 'Error al escribir el volcado SQL.', 'EXPORT_FAILED' );
	}
};

global $wpdb;
$studio_tables = array_values(
	array_filter(
		(array) $wpdb->get_col( 'SHOW TABLES' ),
		static function ( $table ) use ( $wpdb ) {
			return is_string( $table ) && 0 === strpos( $table, $wpdb->prefix );
		}
	)
);

$studio_write(
	"-- WordPress Theme Studio SQL dump\n" .
	'-- Origen: ' . str_replace( array( "\n", "\r" ), '', home_url() ) . "\n" .
	'-- Fecha: ' . gmdate( 'c' ) . "\n" .
	'-- Destino: ' . $studio_target . "\n" .
	'-- Prefijo: ' . $wpdb->prefix . "\n" .
	'-- WordPress: ' . get_bloginfo( 'version' ) . "\n" .
	"-- Cárgalo con import-studio-sql.php en una base de datos vacía.\n\n" .
	"SET NAMES utf8mb4;\n" .
	"SET SESSION sql_mode = 'NO_AUTO_VALUE_ON_ZERO';\n" .
	"SET FOREIGN_KEY_CHECKS = 0;\n" .
	"SET UNIQUE_CHECKS = 0;\n\n"
);

$studio_counts = array();
foreach ( $studio_tables as $studio_table ) {
	$studio_create = $wpdb->get_row( 'SHOW CREATE TABLE ' . studio_sql_identifier( $studio_table ), ARRAY_N );
	if ( ! is_array( $studio_create ) || empty( $studio_create[1] ) ) {
		fclose( $studio_fh ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_fclose
		@unlink( $studio_path ); // phpcs:ignore WordPress.PHP.NoSilencedErrors.Discouraged
		studio_runtime_fail( sprintf( 'No se pudo leer la estructura de %s: %s', $studio_table, $wpdb->last_error ), 'EXPORT_FAILED' );
	}
	$studio_ddl = (string) $studio_create[1];
	if ( 'mariadb1011' === $studio_target ) {
		// MariaDB 10.11 no tiene las collations utf8mb4_0900_*; utf8mb4_unicode_520_ci es la equivalente de WordPress.
		$studio_ddl = (string) preg_replace( '/utf8mb4_0900_[a-z_]+/', 'utf8mb4_unicode_520_ci', $studio_ddl );
	}
	$studio_write( '-- Tabla ' . $studio_table . "\n" . $studio_ddl . ";\n" );

	$studio_columns = null;
	$studio_rows    = 0;
	for ( $studio_offset = 0; ; $studio_offset += STUDIO_SQL_BATCH ) {
		// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- identificador citado; límites enteros.
		$studio_batch = $wpdb->get_results( sprintf( 'SELECT * FROM %s LIMIT %d OFFSET %d', studio_sql_identifier( $studio_table ), STUDIO_SQL_BATCH, $studio_offset ), ARRAY_A );
		if ( '' !== $wpdb->last_error ) {
			fclose( $studio_fh ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_fclose
			@unlink( $studio_path ); // phpcs:ignore WordPress.PHP.NoSilencedErrors.Discouraged
			studio_runtime_fail( sprintf( 'Error leyendo %s: %s', $studio_table, $wpdb->last_error ), 'EXPORT_FAILED' );
		}
		if ( empty( $studio_batch ) ) {
			break;
		}
		if ( null === $studio_columns ) {
			$studio_columns = implode( ', ', array_map( 'studio_sql_identifier', array_keys( $studio_batch[0] ) ) );
		}
		$studio_values = array();
		foreach ( $studio_batch as $studio_row ) {
			$studio_values[] = '(' . implode( ', ', array_map( 'studio_sql_quote', array_values( $studio_row ) ) ) . ')';
		}
		$studio_write( 'INSERT INTO ' . studio_sql_identifier( $studio_table ) . ' (' . $studio_columns . ') VALUES ' . implode( ', ', $studio_values ) . ";\n" );
		$studio_rows += count( $studio_batch );
		if ( count( $studio_batch ) < STUDIO_SQL_BATCH ) {
			break;
		}
	}
	$studio_counts[ $studio_table ] = $studio_rows;
	$studio_write( "\n" );
}

$studio_write(
	"SET UNIQUE_CHECKS = 1;\n" .
	"SET FOREIGN_KEY_CHECKS = 1;\n" .
	'-- Fin del volcado: ' . count( $studio_tables ) . ' tablas, ' . array_sum( $studio_counts ) . " filas\n"
);
fclose( $studio_fh ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_fclose

studio_runtime_finish(
	array(
		'bytes'  => $studio_written,
		'tables' => $studio_counts,
	)
);
