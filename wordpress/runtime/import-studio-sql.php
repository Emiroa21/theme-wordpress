<?php
/**
 * Importador protegido de volcados del estudio en MySQL 8.4 / MariaDB 10.11.
 *
 * Se ejecuta con PHP CLI nativo (con mysqli) en el servidor de destino, nunca
 * desde la web ni desde el estudio. Solo carga en una base de datos VACÍA y solo
 * archivos completos generados por export-sql.php.
 *
 * Uso:
 *   STUDIO_DB_PASSWORD='***' php import-studio-sql.php \
 *     --host=127.0.0.1 --port=3306 --user=wp --database=wordpress \
 *     --file=studio-2026-11-27.sql [--site-url=https://ejemplo.com]
 *
 * La contraseña se lee de STUDIO_DB_PASSWORD (no en la línea de órdenes).
 * --site-url actualiza solo las opciones «siteurl» y «home»; para reemplazar
 * URLs dentro del contenido usa después `wp search-replace` o Puente Sync.
 *
 * @package StudioRuntime
 */

declare(strict_types=1);

if ( PHP_SAPI !== 'cli' ) {
	http_response_code( 404 );
	exit( 1 );
}

/**
 * Escribe en stderr y termina con error.
 */
function studio_import_fail( string $message ): void {
	fwrite( STDERR, '✖ ' . $message . PHP_EOL );
	exit( 1 );
}

if ( ! extension_loaded( 'mysqli' ) ) {
	studio_import_fail( 'La extensión mysqli no está disponible en este PHP.' );
}

$studio_opts = getopt( '', array( 'host:', 'port:', 'user:', 'database:', 'file:', 'socket:', 'site-url:' ) );
foreach ( array( 'user', 'database', 'file' ) as $studio_required ) {
	if ( empty( $studio_opts[ $studio_required ] ) ) {
		studio_import_fail( "Falta --{$studio_required}. Ver la cabecera de este archivo." );
	}
}

$studio_file = (string) $studio_opts['file'];
if ( ! is_file( $studio_file ) || ! is_readable( $studio_file ) ) {
	studio_import_fail( 'No se puede leer el archivo ' . $studio_file );
}

// El volcado debe estar completo: cabecera y marca de fin.
$studio_fh    = fopen( $studio_file, 'rb' );
$studio_first = (string) fgets( $studio_fh );
if ( 0 !== strpos( $studio_first, '-- WordPress Theme Studio SQL dump' ) ) {
	studio_import_fail( 'El archivo no es un volcado de WordPress Theme Studio.' );
}
fseek( $studio_fh, max( 0, filesize( $studio_file ) - 256 ) );
if ( false === strpos( (string) stream_get_contents( $studio_fh ), '-- Fin del volcado' ) ) {
	studio_import_fail( 'El volcado está incompleto (falta la marca de fin).' );
}
rewind( $studio_fh );

$studio_prefix = 'wp_';
$studio_header = (string) fread( $studio_fh, 2048 );
if ( preg_match( '/^-- Prefijo: ([A-Za-z0-9_]+)$/m', $studio_header, $studio_match ) ) {
	$studio_prefix = $studio_match[1];
}
rewind( $studio_fh );

$studio_password = getenv( 'STUDIO_DB_PASSWORD' );
mysqli_report( MYSQLI_REPORT_ERROR | MYSQLI_REPORT_STRICT );
try {
	$studio_db = new mysqli(
		(string) ( $studio_opts['host'] ?? '127.0.0.1' ),
		(string) $studio_opts['user'],
		false === $studio_password ? '' : $studio_password,
		(string) $studio_opts['database'],
		(int) ( $studio_opts['port'] ?? 3306 ),
		isset( $studio_opts['socket'] ) ? (string) $studio_opts['socket'] : null
	);
	$studio_db->set_charset( 'utf8mb4' );
} catch ( mysqli_sql_exception $studio_error ) {
	studio_import_fail( 'No se pudo conectar: ' . $studio_error->getMessage() );
}

$studio_existing = $studio_db->query( 'SHOW TABLES' );
if ( $studio_existing->num_rows > 0 ) {
	studio_import_fail( 'La base de datos no está vacía. El importador solo carga en una base vacía.' );
}

$studio_statement  = '';
$studio_executed   = 0;
$studio_line_no    = 0;
$studio_stmt_start = 0;
while ( false !== ( $studio_line = fgets( $studio_fh ) ) ) {
	++$studio_line_no;
	$studio_trim = rtrim( $studio_line, "\r\n" );
	if ( '' === $studio_statement && ( '' === trim( $studio_trim ) || 0 === strpos( $studio_trim, '--' ) ) ) {
		continue;
	}
	if ( '' === $studio_statement ) {
		$studio_stmt_start = $studio_line_no;
	}
	$studio_statement .= $studio_line;
	if ( ';' !== substr( $studio_trim, -1 ) ) {
		continue;
	}
	try {
		$studio_db->query( $studio_statement );
	} catch ( mysqli_sql_exception $studio_error ) {
		studio_import_fail(
			sprintf(
				'Error en la sentencia de la línea %d: %s. La base quedó a medias: bórrala y repite.',
				$studio_stmt_start,
				$studio_error->getMessage()
			)
		);
	}
	++$studio_executed;
	$studio_statement = '';
}
fclose( $studio_fh );

if ( '' !== trim( $studio_statement ) ) {
	studio_import_fail( 'El volcado termina con una sentencia incompleta.' );
}

if ( ! empty( $studio_opts['site-url'] ) ) {
	$studio_url = rtrim( (string) $studio_opts['site-url'], '/' );
	if ( false === filter_var( $studio_url, FILTER_VALIDATE_URL ) ) {
		studio_import_fail( '--site-url no es una URL válida.' );
	}
	$studio_update = $studio_db->prepare( 'UPDATE `' . str_replace( '`', '', $studio_prefix ) . "options` SET option_value = ? WHERE option_name IN ('siteurl', 'home')" );
	$studio_update->bind_param( 's', $studio_url );
	$studio_update->execute();
}

$studio_tables = $studio_db->query( 'SHOW TABLES' )->num_rows;
fwrite( STDOUT, sprintf( '✔ Importación completa: %d sentencias, %d tablas.%s', $studio_executed, $studio_tables, PHP_EOL ) );
exit( 0 );
