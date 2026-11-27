<?php
/**
 * Migración selectiva por paquetes.
 *
 * Exportar (por pasos, con progreso): manifest.json (versiones, URL de origen,
 * conteos y SHA-256 de cada archivo), terms.json, content-NNNN.json (500
 * elementos por lote), options.json, medios en partes de 8 MiB y, opcional, los
 * archivos del tema activo (y su padre). Se empaqueta en ZIP si hay ZipArchive.
 *
 * Importar (por pasos): subida troceada y reanudable, verificación de tamaño y
 * SHA-256 de cada archivo, URLs convertidas al destino (también en datos
 * serializados y bloques), modo Fusionar (por UUID) o Reemplazar (exige escribir
 * CONFIRMAR y crea antes un respaldo), y un informe final origen/destino.
 *
 * @package PuenteSync
 */

defined( 'ABSPATH' ) || exit;

/**
 * Migración.
 */
final class Puente_Migration {

	const FORMAT     = 'puente-migration';
	const BATCH      = 500;
	const PART       = 8388608; // 8 MiB.
	const CONFIRM    = 'CONFIRMAR';
	const JOB_PREFIX = 'puente_job_';

	/** Opciones básicas que viajan con la base de datos. */
	const OPTIONS = array( 'blogname', 'blogdescription', 'permalink_structure', 'show_on_front', 'page_on_front', 'page_for_posts', 'posts_per_page', 'date_format', 'time_format', 'start_of_week', 'timezone_string', 'gmt_offset' );

	/** Carpeta privada de trabajos. */
	public static function base_dir() {
		$uploads = wp_upload_dir( null, false );
		$dir     = trailingslashit( $uploads['basedir'] ) . 'puente-migrations';
		if ( ! is_dir( $dir ) ) {
			wp_mkdir_p( $dir );
			file_put_contents( $dir . '/index.php', "<?php\n// Silencio.\n" ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_file_put_contents
			file_put_contents( $dir . '/.htaccess', "Require all denied\nDeny from all\n" ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_file_put_contents
		}
		return $dir;
	}

	/**
	 * @param string $job Id del trabajo.
	 */
	private static function job_dir( $job ) {
		return self::base_dir() . '/' . $job;
	}

	/**
	 * @param string $job Id.
	 * @return array<string, mixed>|null
	 */
	public static function job( $job ) {
		if ( ! puente_is_uuid( $job ) ) {
			return null;
		}
		$state = get_option( self::JOB_PREFIX . $job );
		return is_array( $state ) ? $state : null;
	}

	/**
	 * @param array $state Estado.
	 */
	private static function save_job( array $state ) {
		update_option( self::JOB_PREFIX . $state['id'], $state, false );
	}

	/**
	 * Escribe un archivo JSON del paquete y lo registra en el manifest.
	 *
	 * @param array  $state Estado (por referencia).
	 * @param string $name  Nombre relativo.
	 * @param mixed  $data  Contenido.
	 */
	private static function put_json( array &$state, $name, $data ) {
		$path = self::job_dir( $state['id'] ) . '/' . $name;
		$json = (string) wp_json_encode( $data, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE );
		file_put_contents( $path, $json ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_file_put_contents
		$state['files'][ $name ] = array(
			'sha256' => hash( 'sha256', $json ),
			'size'   => strlen( $json ),
		);
	}

	// --- Exportación -----------------------------------------------------------

	/**
	 * Inicia una exportación.
	 *
	 * @param array{everything?:bool, theme?:bool, database?:bool, media?:bool} $parts Partes elegidas.
	 * @return array<string, mixed>|WP_Error Estado.
	 */
	public static function start_export( array $parts ) {
		$everything = ! empty( $parts['everything'] );
		$parts      = array(
			'theme'    => $everything || ! empty( $parts['theme'] ),
			'database' => $everything || ! empty( $parts['database'] ),
			'media'    => $everything || ( ! empty( $parts['media'] ) && ! empty( $parts['database'] ) ),
		);
		if ( ! $parts['theme'] && ! $parts['database'] ) {
			return new WP_Error( 'puente_migration_empty', __( 'Elige al menos el tema o la base de datos.', 'puente-sync' ), array( 'status' => 400 ) );
		}
		$id = wp_generate_uuid4();
		wp_mkdir_p( self::job_dir( $id ) );

		$posts = array();
		$terms = array();
		$media = array();
		if ( $parts['database'] ) {
			$posts = get_posts(
				array(
					'post_type'      => Puente_Serializer::post_types(),
					'post_status'    => array( 'publish', 'draft', 'pending', 'private', 'future' ),
					'posts_per_page' => -1,
					'fields'         => 'ids',
					'orderby'        => 'ID',
					'order'          => 'ASC',
				)
			);
			$terms = get_terms(
				array(
					'taxonomy'   => Puente_Serializer::taxonomies(),
					'hide_empty' => false,
					'fields'     => 'ids',
				)
			);
			$terms = is_wp_error( $terms ) ? array() : $terms;
			if ( $parts['media'] ) {
				$media = get_posts(
					array(
						'post_type'      => 'attachment',
						'post_status'    => 'inherit',
						'posts_per_page' => -1,
						'fields'         => 'ids',
						'orderby'        => 'ID',
						'order'          => 'ASC',
					)
				);
			}
		}
		$state = array(
			'id'       => $id,
			'kind'     => 'export',
			'parts'    => $parts,
			'queue'    => array_merge( array_map( 'intval', $media ), array_map( 'intval', $posts ) ),
			'terms'    => array_map( 'intval', $terms ),
			'media'    => array_map( 'intval', $media ),
			'step'     => $parts['database'] ? 'terms' : 'theme',
			'batch'    => 0,
			'done'     => 0,
			'total'    => 1 + count( $posts ) + count( $media ) * 2 + ( $parts['theme'] ? 1 : 0 ) + 1,
			'files'    => array(),
			'counts'   => array(
				'terms'       => count( $terms ),
				'posts'       => count( $posts ),
				'attachments' => count( $media ),
			),
			'created'  => time(),
			'finished' => false,
		);
		self::save_job( $state );
		return self::public_state( $state );
	}

	/**
	 * Avanza un paso de la exportación.
	 *
	 * @param string $job Id.
	 * @return array<string, mixed>|WP_Error
	 */
	public static function export_step( $job ) {
		$state = self::job( $job );
		if ( ! $state || 'export' !== $state['kind'] ) {
			return new WP_Error( 'puente_job', __( 'Trabajo de exportación no encontrado.', 'puente-sync' ), array( 'status' => 404 ) );
		}
		if ( $state['finished'] ) {
			return self::public_state( $state );
		}
		$dir = self::job_dir( $job );

		switch ( $state['step'] ) {
			case 'terms':
				$terms = array();
				foreach ( $state['terms'] as $term_id ) {
					$term = get_term( $term_id );
					if ( $term instanceof WP_Term ) {
						$terms[] = Puente_Serializer::export_term( $term );
					}
				}
				// Padres antes que hijos.
				usort(
					$terms,
					static function ( $a, $b ) {
						return ( null === $a['parent'] ? 0 : 1 ) <=> ( null === $b['parent'] ? 0 : 1 );
					}
				);
				self::put_json( $state, 'terms.json', $terms );
				$state['step'] = 'content';
				++$state['done'];
				break;

			case 'content':
				$ids   = array_slice( $state['queue'], $state['batch'] * self::BATCH, self::BATCH );
				$items = array();
				foreach ( $ids as $id ) {
					$post = get_post( $id );
					if ( $post instanceof WP_Post ) {
						$items[] = 'attachment' === $post->post_type ? Puente_Serializer::export_attachment( $post ) : Puente_Serializer::export_post( $post );
					}
				}
				if ( $items ) {
					self::put_json( $state, sprintf( 'content-%04d.json', $state['batch'] + 1 ), $items );
				}
				$state['done'] += count( $ids );
				++$state['batch'];
				if ( $state['batch'] * self::BATCH >= count( $state['queue'] ) ) {
					$state['step']  = $state['parts']['media'] && $state['media'] ? 'media' : 'options';
					$state['batch'] = 0;
				}
				break;

			case 'media':
				$id   = (int) $state['media'][ $state['batch'] ];
				$file = Puente_Media::local_file( $id );
				if ( $file ) {
					$sha    = hash_file( 'sha256', $file );
					$handle = fopen( $file, 'rb' ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_fopen
					wp_mkdir_p( $dir . '/media' );
					for ( $part = 1; ! feof( $handle ); $part++ ) {
						$data = (string) fread( $handle, self::PART ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_fread
						if ( '' === $data && $part > 1 ) {
							break;
						}
						$name = sprintf( 'media/%s.part-%04d', $sha, $part );
						file_put_contents( $dir . '/' . $name, $data ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_file_put_contents
						$state['files'][ $name ] = array(
							'sha256' => hash( 'sha256', $data ),
							'size'   => strlen( $data ),
						);
					}
					fclose( $handle ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_fclose
				}
				++$state['done'];
				++$state['batch'];
				if ( $state['batch'] >= count( $state['media'] ) ) {
					$state['step']  = 'options';
					$state['batch'] = 0;
				}
				break;

			case 'options':
				$options = array();
				foreach ( self::OPTIONS as $name ) {
					$value = get_option( $name );
					if ( in_array( $name, array( 'page_on_front', 'page_for_posts' ), true ) ) {
						$value = (int) $value > 0 && get_post( (int) $value ) ? Puente_Identity::post_uuid( (int) $value ) : null;
					}
					$options[ $name ] = $value;
				}
				self::put_json( $state, 'options.json', Puente_Urls::to_tokens( $options ) );
				$state['step'] = $state['parts']['theme'] ? 'theme' : 'finalize';
				++$state['done'];
				break;

			case 'theme':
				$themes = array_unique( array( get_stylesheet(), get_template() ) );
				foreach ( $themes as $slug ) {
					$root  = get_theme_root( $slug ) . '/' . $slug;
					$files = new RecursiveIteratorIterator( new RecursiveDirectoryIterator( $root, FilesystemIterator::SKIP_DOTS ) );
					foreach ( $files as $file ) {
						$relative = ltrim( str_replace( '\\', '/', substr( $file->getPathname(), strlen( $root ) ) ), '/' );
						if ( '' === $relative || preg_match( '#(^|/)(node_modules|\.git)(/|$)#', $relative ) ) {
							continue;
						}
						$name = 'theme/' . $slug . '/' . $relative;
						wp_mkdir_p( dirname( $dir . '/' . $name ) );
						copy( $file->getPathname(), $dir . '/' . $name );
						$state['files'][ $name ] = array(
							'sha256' => hash_file( 'sha256', $dir . '/' . $name ),
							'size'   => (int) filesize( $dir . '/' . $name ),
						);
					}
				}
				$state['themes'] = $themes;
				$state['step']   = 'finalize';
				++$state['done'];
				break;

			case 'finalize':
				$manifest = array(
					'format'  => self::FORMAT,
					'v'       => 1,
					'created' => gmdate( 'c' ),
					'source'  => array(
						'site'      => puente_site_id(),
						'url'       => home_url( '/' ),
						'wordpress' => get_bloginfo( 'version' ),
						'php'       => PHP_VERSION,
						'plugin'    => PUENTE_VERSION,
						'theme'     => get_stylesheet(),
					),
					'parts'   => $state['parts'],
					'counts'  => $state['counts'],
					'themes'  => $state['themes'] ?? array(),
					'files'   => $state['files'],
				);
				file_put_contents( $dir . '/manifest.json', wp_json_encode( $manifest, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE ) ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_file_put_contents
				$state['package'] = self::package( $state['id'] );
				$state['finished'] = true;
				$state['done']     = $state['total'];
				Puente_Log::add( 'info', __( 'Paquete de migración generado.', 'puente-sync' ) );
				break;
		}
		self::save_job( $state );
		return self::public_state( $state );
	}

	/**
	 * Empaqueta la carpeta del trabajo en ZIP (si hay ZipArchive).
	 *
	 * @param string $job Id.
	 * @return string Ruta del ZIP o de la carpeta (partes sueltas).
	 */
	private static function package( $job ) {
		$dir = self::job_dir( $job );
		if ( ! class_exists( 'ZipArchive' ) ) {
			return $dir;
		}
		$zip_path = self::base_dir() . '/puente-migracion-' . $job . '.zip';
		$zip      = new ZipArchive();
		$zip->open( $zip_path, ZipArchive::CREATE | ZipArchive::OVERWRITE );
		$files = new RecursiveIteratorIterator( new RecursiveDirectoryIterator( $dir, FilesystemIterator::SKIP_DOTS ) );
		foreach ( $files as $file ) {
			$zip->addFile( $file->getPathname(), ltrim( str_replace( '\\', '/', substr( $file->getPathname(), strlen( $dir ) ) ), '/' ) );
		}
		$zip->close();
		self::remove_dir( $dir );
		return $zip_path;
	}

	/**
	 * Borra una carpeta del área de trabajo.
	 *
	 * @param string $dir Carpeta.
	 */
	private static function remove_dir( $dir ) {
		if ( ! is_dir( $dir ) || 0 !== strpos( realpath( $dir ), realpath( self::base_dir() ) ) ) {
			return;
		}
		$items = new RecursiveIteratorIterator( new RecursiveDirectoryIterator( $dir, FilesystemIterator::SKIP_DOTS ), RecursiveIteratorIterator::CHILD_FIRST );
		foreach ( $items as $item ) {
			$item->isDir() ? rmdir( $item->getPathname() ) : wp_delete_file( $item->getPathname() ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_rmdir
		}
		rmdir( $dir ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_rmdir
	}

	/**
	 * Estado visible para la interfaz (sin rutas internas).
	 *
	 * @param array $state Estado.
	 */
	private static function public_state( array $state ) {
		$public = array(
			'id'       => $state['id'],
			'kind'     => $state['kind'],
			'step'     => $state['step'],
			'done'     => (int) $state['done'],
			'total'    => max( 1, (int) $state['total'] ),
			'finished' => (bool) $state['finished'],
		);
		foreach ( array( 'counts', 'report', 'mode', 'backup', 'errors', 'parts' ) as $key ) {
			if ( isset( $state[ $key ] ) ) {
				$public[ $key ] = $state[ $key ];
			}
		}
		if ( ! empty( $state['package'] ) && is_file( $state['package'] ) ) {
			$public['size']   = (int) filesize( $state['package'] );
			$public['sha256'] = hash_file( 'sha256', $state['package'] );
		}
		return $public;
	}

	/**
	 * Envía el paquete terminado como descarga.
	 *
	 * @param string $job Id.
	 */
	public static function send_package( $job ) {
		$state = self::job( $job );
		if ( ! $state || empty( $state['finished'] ) || empty( $state['package'] ) || ! is_file( $state['package'] ) ) {
			wp_die( esc_html__( 'El paquete no existe o no ha terminado.', 'puente-sync' ), 404 );
		}
		nocache_headers();
		header( 'Content-Type: application/zip' );
		header( 'Content-Length: ' . filesize( $state['package'] ) );
		header( 'Content-Disposition: attachment; filename="' . basename( $state['package'] ) . '"' );
		readfile( $state['package'] ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_readfile
		exit;
	}

	// --- Importación -----------------------------------------------------------

	/**
	 * Abre un paquete ya subido (por SHA-256) y prepara la importación.
	 *
	 * @param string $sha256  SHA-256 del ZIP subido en fragmentos.
	 * @param string $mode    merge|replace.
	 * @param string $confirm Texto de confirmación para reemplazar.
	 * @return array<string, mixed>|WP_Error
	 */
	public static function start_import( $sha256, $mode, $confirm ) {
		if ( ! in_array( $mode, array( 'merge', 'replace' ), true ) ) {
			return new WP_Error( 'puente_mode', __( 'Modo no válido.', 'puente-sync' ), array( 'status' => 400 ) );
		}
		if ( 'replace' === $mode && self::CONFIRM !== $confirm ) {
			return new WP_Error( 'puente_confirm', __( 'Para reemplazar el contenido escribe CONFIRMAR.', 'puente-sync' ), array( 'status' => 400 ) );
		}
		if ( ! Puente_Media::is_staged( $sha256 ) ) {
			return new WP_Error( 'puente_upload', __( 'El paquete no se ha subido completo.', 'puente-sync' ), array( 'status' => 400 ) );
		}
		if ( ! class_exists( 'ZipArchive' ) ) {
			return new WP_Error( 'puente_zip', __( 'Este servidor no tiene ZipArchive para abrir el paquete.', 'puente-sync' ), array( 'status' => 500 ) );
		}
		$id  = wp_generate_uuid4();
		$dir = self::job_dir( $id );
		wp_mkdir_p( $dir );

		$zip = new ZipArchive();
		if ( true !== $zip->open( Puente_Media::staged_path( $sha256 ) ) ) {
			return new WP_Error( 'puente_zip_open', __( 'El archivo no es un ZIP válido.', 'puente-sync' ), array( 'status' => 400 ) );
		}
		for ( $i = 0; $i < $zip->numFiles; $i++ ) {
			$name = (string) $zip->getNameIndex( $i );
			if ( '' === $name || false !== strpos( $name, '..' ) || '/' === $name[0] || false !== strpos( $name, '\\' ) || preg_match( '#^[a-z]:#i', $name ) ) {
				$zip->close();
				self::remove_dir( $dir );
				return new WP_Error( 'puente_zip_path', __( 'El paquete contiene rutas no permitidas.', 'puente-sync' ), array( 'status' => 400 ) );
			}
		}
		$zip->extractTo( $dir );
		$zip->close();

		$manifest = json_decode( (string) file_get_contents( $dir . '/manifest.json' ), true ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_get_contents_file_get_contents
		if ( ! is_array( $manifest ) || self::FORMAT !== ( $manifest['format'] ?? '' ) || ! is_array( $manifest['files'] ?? null ) ) {
			self::remove_dir( $dir );
			return new WP_Error( 'puente_manifest', __( 'El paquete no tiene un manifest válido.', 'puente-sync' ), array( 'status' => 400 ) );
		}
		foreach ( $manifest['files'] as $name => $info ) {
			$path = $dir . '/' . $name;
			if ( ! is_file( $path ) || (int) filesize( $path ) !== (int) $info['size'] || ! hash_equals( (string) $info['sha256'], (string) hash_file( 'sha256', $path ) ) ) {
				self::remove_dir( $dir );
				return new WP_Error( 'puente_checksum', sprintf( /* translators: %s: file */ __( 'El archivo %s del paquete está dañado (tamaño o SHA-256).', 'puente-sync' ), $name ), array( 'status' => 422 ) );
			}
		}
		wp_delete_file( Puente_Media::staged_path( $sha256 ) );

		$content = array_values( preg_grep( '/^content-\d{4}\.json$/', array_keys( $manifest['files'] ) ) );
		sort( $content );
		$state = array(
			'id'       => $id,
			'kind'     => 'import',
			'mode'     => $mode,
			'manifest' => array_diff_key( $manifest, array( 'files' => true ) ),
			'content'  => $content,
			'media'    => array_values( array_unique( array_map( static function ( $name ) { return substr( basename( $name ), 0, 64 ); }, preg_grep( '#^media/#', array_keys( $manifest['files'] ) ) ) ) ),
			'step'     => 'replace' === $mode ? 'backup' : 'media',
			'batch'    => 0,
			'done'     => 0,
			'total'    => 3 + count( $content ) + count( preg_grep( '#^media/#', array_keys( $manifest['files'] ) ) ) + ( 'replace' === $mode ? 2 : 0 ),
			'retry'    => array(),
			'errors'   => array(),
			'summary'  => array( 'applied' => 0, 'unchanged' => 0, 'errors' => 0 ),
			'finished' => false,
		);
		self::save_job( $state );
		return self::public_state( $state );
	}

	/**
	 * Avanza un paso de la importación.
	 *
	 * @param string $job Id.
	 * @return array<string, mixed>|WP_Error
	 */
	public static function import_step( $job ) {
		$state = self::job( $job );
		if ( ! $state || 'import' !== $state['kind'] ) {
			return new WP_Error( 'puente_job', __( 'Trabajo de importación no encontrado.', 'puente-sync' ), array( 'status' => 404 ) );
		}
		if ( $state['finished'] ) {
			return self::public_state( $state );
		}
		$dir = self::job_dir( $job );

		switch ( $state['step'] ) {
			case 'backup':
				// Respaldo de la base de datos actual (contenido, términos y opciones) antes de reemplazar.
				$backup = self::start_export( array( 'database' => true ) );
				$guard  = 0;
				while ( ! is_wp_error( $backup ) && ! $backup['finished'] && ++$guard < 10000 ) {
					$backup = self::export_step( $backup['id'] );
				}
				if ( is_wp_error( $backup ) ) {
					return $backup;
				}
				$state['backup'] = $backup['id'];
				$state['step']   = 'clear';
				++$state['done'];
				break;

			case 'clear':
				// Reemplazar: se eliminan las entradas sincronizables que no vienen en el paquete (los medios se conservan).
				$incoming = self::incoming_uuids( $dir, $state['content'] );
				$posts    = get_posts(
					array(
						'post_type'      => Puente_Serializer::post_types(),
						'post_status'    => 'any',
						'posts_per_page' => -1,
						'fields'         => 'ids',
					)
				);
				Puente_Tracker::$applying = true;
				foreach ( $posts as $id ) {
					$uuid = get_post_meta( $id, Puente_Identity::META, true );
					if ( ! $uuid || ! isset( $incoming[ $uuid ] ) ) {
						wp_delete_post( (int) $id, true );
					}
				}
				Puente_Tracker::$applying = false;
				$state['step'] = 'media';
				++$state['done'];
				break;

			case 'media':
				if ( ! $state['media'] ) {
					$state['step'] = 'terms';
					break;
				}
				$sha   = $state['media'][ $state['batch'] ];
				$parts = glob( $dir . '/media/' . $sha . '.part-*' );
				sort( $parts );
				if ( ! Puente_Media::is_staged( $sha ) ) {
					$target = Puente_Media::staged_path( $sha ) . '.tmp';
					file_put_contents( $target, '' ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_file_put_contents
					foreach ( $parts as $part ) {
						file_put_contents( $target, file_get_contents( $part ), FILE_APPEND ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_file_put_contents,WordPress.WP.AlternativeFunctions.file_get_contents_file_get_contents
					}
					if ( hash_equals( $sha, (string) hash_file( 'sha256', $target ) ) ) {
						rename( $target, Puente_Media::staged_path( $sha ) ); // phpcs:ignore WordPress.WP.AlternativeFunctions.rename_rename
					} else {
						wp_delete_file( $target );
						$state['errors'][] = sprintf( /* translators: %s: hash */ __( 'Un archivo de medios no supera la verificación (%s).', 'puente-sync' ), substr( $sha, 0, 12 ) );
					}
				}
				$state['done'] += count( $parts );
				++$state['batch'];
				if ( $state['batch'] >= count( $state['media'] ) ) {
					$state['step']  = 'terms';
					$state['batch'] = 0;
				}
				break;

			case 'terms':
				$terms = is_file( $dir . '/terms.json' ) ? json_decode( (string) file_get_contents( $dir . '/terms.json' ), true ) : array(); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_get_contents_file_get_contents
				foreach ( (array) $terms as $payload ) {
					self::apply_payload( $state, $payload );
				}
				$state['step'] = 'content';
				++$state['done'];
				break;

			case 'content':
				if ( ! $state['content'] ) {
					$state['step'] = 'options';
					break;
				}
				$items = json_decode( (string) file_get_contents( $dir . '/' . $state['content'][ $state['batch'] ] ), true ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_get_contents_file_get_contents
				foreach ( (array) $items as $payload ) {
					self::apply_payload( $state, $payload );
				}
				++$state['done'];
				++$state['batch'];
				if ( $state['batch'] >= count( $state['content'] ) ) {
					// Segunda pasada para referencias que llegaron después (padres, medios, bloques).
					foreach ( $state['retry'] as $payload ) {
						self::apply_payload( $state, $payload, false );
					}
					$state['retry'] = array();
					$state['step']  = 'options';
					$state['batch'] = 0;
				}
				break;

			case 'options':
				if ( is_file( $dir . '/options.json' ) ) {
					$options = Puente_Urls::from_tokens( (array) json_decode( (string) file_get_contents( $dir . '/options.json' ), true ) ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_get_contents_file_get_contents
					foreach ( $options as $name => $value ) {
						if ( ! in_array( $name, self::OPTIONS, true ) ) {
							continue;
						}
						if ( in_array( $name, array( 'page_on_front', 'page_for_posts' ), true ) ) {
							$value = $value ? Puente_Identity::find_post( (string) $value ) : 0;
						}
						update_option( $name, $value );
					}
					flush_rewrite_rules( false );
				}
				$state['step'] = 'theme';
				++$state['done'];
				break;

			case 'theme':
				$themes = (array) ( $state['manifest']['themes'] ?? array() );
				if ( $themes && defined( 'STUDIO_RUNTIME' ) && STUDIO_RUNTIME ) {
					// En el estudio los temas son montajes en vivo de wordpress/themes: se editan ahí, no se importan.
					$state['errors'][] = __( 'Estás en el estudio: el tema del paquete no se copia (los temas se editan en wordpress/themes).', 'puente-sync' );
				} elseif ( $themes && current_user_can( 'install_themes' ) ) {
					foreach ( $themes as $slug ) {
						$slug = sanitize_file_name( (string) $slug );
						$from = $dir . '/theme/' . $slug;
						if ( '' === $slug || ! is_dir( $from ) ) {
							continue;
						}
						$to = get_theme_root() . '/' . $slug;
						if ( is_dir( $to ) ) {
							// Respaldo de lo que se sobrescribe; el tema no se activa solo.
							$backup = self::base_dir() . '/tema-' . $slug . '-' . gmdate( 'Ymd-His' );
							rename( $to, $backup ); // phpcs:ignore WordPress.WP.AlternativeFunctions.rename_rename
							$state['theme_backups'][] = basename( $backup );
						}
						rename( $from, $to ); // phpcs:ignore WordPress.WP.AlternativeFunctions.rename_rename
						$state['themes_installed'][] = $slug;
					}
				} elseif ( $themes ) {
					$state['errors'][] = __( 'No tienes permiso install_themes: el tema del paquete no se copió.', 'puente-sync' );
				}
				$state['step'] = 'report';
				++$state['done'];
				break;

			case 'report':
				$state['report']   = self::report( $dir, $state );
				$state['finished'] = true;
				$state['done']     = $state['total'];
				self::remove_dir( $dir );
				Puente_Log::add( 'info', sprintf( /* translators: 1: applied, 2: errors */ __( 'Migración importada: %1$d elementos aplicados, %2$d errores.', 'puente-sync' ), $state['summary']['applied'], $state['summary']['errors'] ) );
				break;
		}
		self::save_job( $state );
		return self::public_state( $state );
	}

	/**
	 * Aplica una carga útil del paquete (fusión por UUID: la versión del paquete gana).
	 *
	 * @param array $state   Estado (por referencia).
	 * @param array $payload Carga útil.
	 * @param bool  $retry   Guardar para segunda pasada si quedan referencias.
	 */
	private static function apply_payload( array &$state, $payload, $retry = true ) {
		if ( ! is_array( $payload ) || empty( $payload['uuid'] ) || empty( $payload['type'] ) ) {
			return;
		}
		$result = Puente_Applier::apply(
			array(
				'uuid'    => $payload['uuid'],
				'type'    => $payload['type'],
				'action'  => 'upsert',
				'hash'    => $payload['hash'] ?? '',
				'payload' => $payload,
			),
			true
		);
		if ( 'error' === $result['status'] ) {
			++$state['summary']['errors'];
			if ( count( $state['errors'] ) < 50 ) {
				$state['errors'][] = Puente_Conflicts::label( $payload, null ) . ': ' . ( $result['message'] ?? '' );
			}
			return;
		}
		++$state['summary'][ 'unchanged' === $result['status'] ? 'unchanged' : 'applied' ];
		if ( $retry && ! empty( $result['unresolved'] ) ) {
			$state['retry'][] = $payload;
		}
	}

	/**
	 * UUID que trae el paquete (para el modo reemplazar).
	 *
	 * @param string   $dir     Carpeta del trabajo.
	 * @param string[] $content Archivos de contenido.
	 * @return array<string, true>
	 */
	private static function incoming_uuids( $dir, array $content ) {
		$uuids = array();
		foreach ( $content as $name ) {
			foreach ( (array) json_decode( (string) file_get_contents( $dir . '/' . $name ), true ) as $payload ) { // phpcs:ignore WordPress.WP.AlternativeFunctions.file_get_contents_file_get_contents
				if ( isset( $payload['uuid'] ) ) {
					$uuids[ $payload['uuid'] ] = true;
				}
			}
		}
		return $uuids;
	}

	/**
	 * Informe final: conteos del origen frente a lo que existe ahora en destino.
	 *
	 * @param string $dir   Carpeta del trabajo.
	 * @param array  $state Estado.
	 */
	private static function report( $dir, array $state ) {
		$found = array(
			'posts'       => 0,
			'attachments' => 0,
			'terms'       => 0,
		);
		foreach ( $state['content'] as $name ) {
			foreach ( (array) json_decode( (string) file_get_contents( $dir . '/' . $name ), true ) as $payload ) { // phpcs:ignore WordPress.WP.AlternativeFunctions.file_get_contents_file_get_contents
				if ( isset( $payload['uuid'] ) && Puente_Identity::find_post( (string) $payload['uuid'] ) ) {
					++$found[ 'attachment' === $payload['type'] ? 'attachments' : 'posts' ];
				}
			}
		}
		if ( is_file( $dir . '/terms.json' ) ) {
			foreach ( (array) json_decode( (string) file_get_contents( $dir . '/terms.json' ), true ) as $payload ) { // phpcs:ignore WordPress.WP.AlternativeFunctions.file_get_contents_file_get_contents
				if ( isset( $payload['uuid'] ) && Puente_Identity::find_term( (string) $payload['uuid'] ) ) {
					++$found['terms'];
				}
			}
		}
		return array(
			'source'      => (array) ( $state['manifest']['counts'] ?? array() ),
			'destination' => $found,
			'summary'     => $state['summary'],
			'errors'      => $state['errors'],
			'themes'      => $state['themes_installed'] ?? array(),
			'backups'     => $state['theme_backups'] ?? array(),
		);
	}
}
