<?php
/**
 * Transferencia de medios en fragmentos de 8 MiB con verificación SHA-256.
 *
 * Los fragmentos se acumulan en uploads/puente-staging/<sha256>.part (reanudable
 * por desplazamiento) y, cuando el archivo está completo y su SHA-256 coincide,
 * pasa a <sha256>.bin hasta que el aplicador lo mueve a su ruta definitiva.
 *
 * @package PuenteSync
 */

defined( 'ABSPATH' ) || exit;

/**
 * Medios.
 */
final class Puente_Media {

	/** Tamaño máximo aceptado por archivo (2 GiB). */
	const MAX_FILE = 2147483648;

	/** Carpeta privada de trabajo (con .htaccess e index.php). */
	public static function staging_dir() {
		$uploads = wp_upload_dir( null, false );
		$dir     = trailingslashit( $uploads['basedir'] ) . 'puente-staging';
		if ( ! is_dir( $dir ) ) {
			wp_mkdir_p( $dir );
		}
		if ( ! file_exists( $dir . '/index.php' ) ) {
			file_put_contents( $dir . '/index.php', "<?php\n// Silencio.\n" ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_file_put_contents
		}
		if ( ! file_exists( $dir . '/.htaccess' ) ) {
			file_put_contents( $dir . '/.htaccess', "Require all denied\nDeny from all\n" ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_file_put_contents
		}
		return $dir;
	}

	/**
	 * @param string $sha256 Hash del archivo.
	 */
	public static function staged_path( $sha256 ) {
		return self::staging_dir() . '/' . $sha256 . '.bin';
	}

	/**
	 * @param string $sha256 Hash.
	 */
	private static function part_path( $sha256 ) {
		return self::staging_dir() . '/' . $sha256 . '.part';
	}

	/**
	 * ¿Hay un archivo verificado con ese hash listo para aplicar?
	 *
	 * @param string $sha256 Hash.
	 */
	public static function is_staged( $sha256 ) {
		return 1 === preg_match( '/^[0-9a-f]{64}$/', (string) $sha256 ) && is_file( self::staged_path( $sha256 ) );
	}

	/**
	 * Recibe un fragmento. Si el desplazamiento no coincide con lo ya recibido,
	 * devuelve el esperado para reanudar.
	 *
	 * @param string $sha256 Hash del archivo completo.
	 * @param int    $size   Tamaño total.
	 * @param int    $offset Desplazamiento del fragmento.
	 * @param string $data   Bytes del fragmento.
	 * @return array{received:int, complete:bool}|WP_Error
	 */
	public static function receive_chunk( $sha256, $size, $offset, $data ) {
		if ( 1 !== preg_match( '/^[0-9a-f]{64}$/', (string) $sha256 ) ) {
			return new WP_Error( 'puente_media_hash', __( 'Hash de archivo inválido.', 'puente-sync' ), array( 'status' => 400 ) );
		}
		$size = (int) $size;
		if ( $size < 0 || $size > self::MAX_FILE ) {
			return new WP_Error( 'puente_media_size', __( 'Tamaño de archivo no permitido.', 'puente-sync' ), array( 'status' => 413 ) );
		}
		if ( self::is_staged( $sha256 ) ) {
			return array(
				'received' => $size,
				'complete' => true,
			);
		}
		$part     = self::part_path( $sha256 );
		$received = is_file( $part ) ? (int) filesize( $part ) : 0;
		if ( (int) $offset !== $received ) {
			return array(
				'received' => $received,
				'complete' => false,
			);
		}
		if ( strlen( $data ) > PUENTE_CHUNK_SIZE || $received + strlen( $data ) > $size ) {
			return new WP_Error( 'puente_media_chunk', __( 'Fragmento demasiado grande.', 'puente-sync' ), array( 'status' => 413 ) );
		}
		if ( false === file_put_contents( $part, $data, FILE_APPEND ) ) { // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_file_put_contents
			return new WP_Error( 'puente_media_write', __( 'No se pudo escribir el fragmento.', 'puente-sync' ), array( 'status' => 500 ) );
		}
		$received += strlen( $data );
		if ( $received < $size ) {
			return array(
				'received' => $received,
				'complete' => false,
			);
		}
		if ( ! hash_equals( $sha256, (string) hash_file( 'sha256', $part ) ) ) {
			wp_delete_file( $part );
			return new WP_Error( 'puente_media_checksum', __( 'El SHA-256 del archivo recibido no coincide; se descartó.', 'puente-sync' ), array( 'status' => 422 ) );
		}
		rename( $part, self::staged_path( $sha256 ) ); // phpcs:ignore WordPress.WP.AlternativeFunctions.rename_rename
		return array(
			'received' => $received,
			'complete' => true,
		);
	}

	/**
	 * Ruta local verificada del archivo de un adjunto (dentro de uploads).
	 *
	 * @param int $attachment_id Adjunto.
	 * @return string|null
	 */
	public static function local_file( $attachment_id ) {
		$path    = get_attached_file( $attachment_id );
		$uploads = wp_upload_dir( null, false );
		$base    = realpath( $uploads['basedir'] );
		$real    = is_string( $path ) ? realpath( $path ) : false;
		if ( false === $base || false === $real || 0 !== strpos( $real, $base . DIRECTORY_SEPARATOR ) || ! is_file( $real ) ) {
			return null;
		}
		return $real;
	}

	/**
	 * Fragmento de un adjunto local para el otro sitio.
	 *
	 * @param string $uuid   UUID del adjunto.
	 * @param int    $offset Desplazamiento.
	 * @return array<string, mixed>|WP_Error
	 */
	public static function read_chunk( $uuid, $offset ) {
		$id   = Puente_Identity::find_post( $uuid );
		$file = $id ? self::local_file( $id ) : null;
		if ( null === $file ) {
			return new WP_Error( 'puente_media_missing', __( 'Archivo no encontrado.', 'puente-sync' ), array( 'status' => 404 ) );
		}
		$size   = (int) filesize( $file );
		$offset = max( 0, min( (int) $offset, $size ) );
		$handle = fopen( $file, 'rb' ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_fopen
		fseek( $handle, $offset );
		$data = (string) fread( $handle, PUENTE_CHUNK_SIZE ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_fread
		fclose( $handle ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_fclose
		return array(
			'size'   => $size,
			'sha256' => hash_file( 'sha256', $file ),
			'offset' => $offset,
			'data'   => base64_encode( $data ), // phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.obfuscation_base64_encode
		);
	}

	/**
	 * Descarga del otro sitio el archivo de un adjunto (lado del estudio, al recoger).
	 *
	 * @param array $peer    Par.
	 * @param array $payload Carga útil del adjunto.
	 * @return true|WP_Error
	 */
	public static function download( array $peer, array $payload ) {
		$sha  = (string) $payload['sha256'];
		$size = (int) $payload['size'];
		if ( '' === $sha || self::is_staged( $sha ) ) {
			return true;
		}
		$offset = 0;
		$guard  = 0;
		do {
			$chunk = Puente_Client::request(
				$peer,
				'GET',
				'media',
				null,
				array(
					'uuid'   => $payload['uuid'],
					'offset' => $offset,
				)
			);
			if ( is_wp_error( $chunk ) ) {
				return $chunk;
			}
			$data   = base64_decode( (string) $chunk['data'], true ); // phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.obfuscation_base64_decode
			$result = self::receive_chunk( $sha, $size, $offset, false === $data ? '' : $data );
			if ( is_wp_error( $result ) ) {
				return $result;
			}
			$offset = $result['received'];
		} while ( ! $result['complete'] && ++$guard < 1000 && '' !== $data );
		return $result['complete'] ? true : new WP_Error( 'puente_media_incomplete', __( 'La descarga del archivo quedó incompleta.', 'puente-sync' ) );
	}

	/**
	 * Sube al otro sitio el archivo de un adjunto local (lado del estudio, al enviar).
	 *
	 * @param array $peer    Par.
	 * @param array $payload Carga útil del adjunto.
	 * @return true|WP_Error
	 */
	public static function upload( array $peer, array $payload ) {
		$id   = Puente_Identity::find_post( (string) $payload['uuid'] );
		$file = $id ? self::local_file( $id ) : null;
		if ( null === $file || '' === (string) $payload['sha256'] ) {
			return new WP_Error( 'puente_media_missing', __( 'No se encuentra el archivo local del adjunto.', 'puente-sync' ) );
		}
		$size   = (int) filesize( $file );
		$offset = 0;
		$guard  = 0;
		do {
			$handle = fopen( $file, 'rb' ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_fopen
			fseek( $handle, $offset );
			$data = (string) fread( $handle, PUENTE_CHUNK_SIZE ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_fread
			fclose( $handle ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_fclose
			$result = Puente_Client::request(
				$peer,
				'POST',
				'media',
				array(
					'sha256' => $payload['sha256'],
					'size'   => $size,
					'offset' => $offset,
					'data'   => base64_encode( $data ), // phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.obfuscation_base64_encode
				)
			);
			if ( is_wp_error( $result ) ) {
				return $result;
			}
			$offset = (int) $result['received'];
		} while ( empty( $result['complete'] ) && ++$guard < 1000 );
		return ! empty( $result['complete'] ) ? true : new WP_Error( 'puente_media_incomplete', __( 'La subida del archivo quedó incompleta.', 'puente-sync' ) );
	}
}
