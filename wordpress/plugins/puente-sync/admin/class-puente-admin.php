<?php
/**
 * Pantalla de administración: Herramientas → Puente Sync.
 *
 * Pestañas: Estado, Enlace, Sincronización, Conflictos, Ajustes y Guía. Cada
 * acción es un formulario a admin-post.php con nonce y manage_options; toda la
 * salida se escapa.
 *
 * @package PuenteSync
 */

defined( 'ABSPATH' ) || exit;

/**
 * Administración.
 */
final class Puente_Admin {

	const SLUG   = 'puente-sync';
	const NOTICE = 'puente_admin_notice_';

	/** Registra menú, acciones y estilos. */
	public static function register() {
		add_action( 'admin_menu', array( __CLASS__, 'menu' ) );
		add_action( 'admin_enqueue_scripts', array( __CLASS__, 'assets' ) );
		foreach ( array( 'generate_key', 'pair', 'unpair', 'sync', 'resolve', 'export_batch', 'import_batch', 'settings' ) as $action ) {
			add_action( 'admin_post_puente_' . $action, array( __CLASS__, 'handle_' . $action ) );
		}
	}

	/** Entrada en Herramientas. */
	public static function menu() {
		add_management_page( __( 'Puente Sync', 'puente-sync' ), __( 'Puente Sync', 'puente-sync' ), 'manage_options', self::SLUG, array( __CLASS__, 'render' ) );
	}

	/**
	 * @param string $hook Pantalla actual.
	 */
	public static function assets( $hook ) {
		if ( 'tools_page_' . self::SLUG === $hook ) {
			wp_enqueue_style( 'puente-admin', PUENTE_URL . 'assets/admin.css', array(), PUENTE_VERSION );
			wp_enqueue_script( 'puente-migration', PUENTE_URL . 'assets/migration.js', array( 'wp-api-fetch', 'wp-i18n' ), PUENTE_VERSION, true );
			wp_set_script_translations( 'puente-migration', 'puente-sync' );
			wp_localize_script(
				'puente-migration',
				'puenteMigration',
				array(
					'downloadBase' => rest_url( 'puente/v1/admin/migration/download/' ),
					'nonce'        => wp_create_nonce( 'wp_rest' ),
					'chunk'        => PUENTE_CHUNK_SIZE,
					'confirmWord'  => Puente_Migration::CONFIRM,
				)
			);
		}
	}

	/**
	 * URL de una pestaña.
	 *
	 * @param string $tab Pestaña.
	 */
	private static function tab_url( $tab ) {
		return add_query_arg(
			array(
				'page' => self::SLUG,
				'tab'  => $tab,
			),
			admin_url( 'tools.php' )
		);
	}

	/**
	 * Comprueba permiso y nonce de una acción.
	 *
	 * @param string $action Acción.
	 */
	private static function guard( $action ) {
		if ( ! current_user_can( 'manage_options' ) ) {
			wp_die( esc_html__( 'No tienes permiso para hacer esto.', 'puente-sync' ), 403 );
		}
		check_admin_referer( 'puente_' . $action );
	}

	/**
	 * Aviso para mostrar tras redirigir.
	 *
	 * @param string $type    success|error|warning.
	 * @param string $message Mensaje.
	 * @param string $extra   Texto extra (p. ej. la clave generada).
	 */
	private static function notice( $type, $message, $extra = '' ) {
		set_transient(
			self::NOTICE . get_current_user_id(),
			array(
				'type'    => $type,
				'message' => $message,
				'extra'   => $extra,
			),
			120
		);
	}

	/**
	 * @param string $tab Pestaña destino.
	 */
	private static function back( $tab ) {
		wp_safe_redirect( self::tab_url( $tab ) );
		exit;
	}

	/**
	 * Resumen legible de un resultado de sincronización.
	 *
	 * @param array|WP_Error $result Resultado.
	 */
	private static function describe( $result ) {
		if ( is_wp_error( $result ) ) {
			return $result->get_error_message();
		}
		return sprintf(
			/* translators: 1: applied, 2: unchanged, 3: conflicts, 4: errors */
			__( '%1$d aplicados, %2$d sin cambios, %3$d conflictos, %4$d errores', 'puente-sync' ),
			$result['applied'],
			$result['unchanged'],
			$result['conflicts'],
			count( $result['errors'] )
		);
	}

	// --- Acciones -------------------------------------------------------------

	/** Genera una clave de enlace. */
	public static function handle_generate_key() {
		self::guard( 'generate_key' );
		$key = Puente_Peers::create_pairing_key();
		self::notice( 'success', __( 'Clave generada. Pégala en el estudio antes de 15 minutos; solo sirve una vez.', 'puente-sync' ), $key['key'] );
		self::back( 'link' );
	}

	/** Enlaza usando una clave. */
	public static function handle_pair() {
		self::guard( 'pair' );
		$key  = isset( $_POST['puente_key'] ) ? sanitize_text_field( wp_unslash( $_POST['puente_key'] ) ) : '';
		$peer = Puente_Peers::pair_with_key( $key );
		is_wp_error( $peer )
			? self::notice( 'error', $peer->get_error_message() )
			: self::notice( 'success', __( 'Sitios enlazados correctamente.', 'puente-sync' ) );
		self::back( 'link' );
	}

	/** Elimina un enlace. */
	public static function handle_unpair() {
		self::guard( 'unpair' );
		$id = isset( $_POST['peer'] ) ? sanitize_text_field( wp_unslash( $_POST['peer'] ) ) : '';
		Puente_Peers::delete( $id );
		self::notice( 'success', __( 'Enlace eliminado.', 'puente-sync' ) );
		self::back( 'link' );
	}

	/** Sincronizar ahora. */
	public static function handle_sync() {
		self::guard( 'sync' );
		$id = isset( $_POST['peer'] ) ? sanitize_text_field( wp_unslash( $_POST['peer'] ) ) : '';
		if ( ! Puente_Peers::get( $id ) ) {
			self::notice( 'error', __( 'Sitio no emparejado.', 'puente-sync' ) );
			self::back( 'sync' );
		}
		$result = Puente_Sync::sync_now( $id );
		$failed = is_wp_error( $result['pull'] ) || is_wp_error( $result['push'] );
		self::notice(
			$failed ? 'error' : 'success',
			sprintf(
				/* translators: 1: pull summary, 2: push summary */
				__( 'Recibidos: %1$s. Enviados: %2$s.', 'puente-sync' ),
				self::describe( $result['pull'] ),
				self::describe( $result['push'] )
			)
		);
		self::back( Puente_Conflicts::count_open() ? 'conflicts' : 'sync' );
	}

	/** Resuelve un conflicto. */
	public static function handle_resolve() {
		self::guard( 'resolve' );
		$id         = isset( $_POST['conflict'] ) ? absint( $_POST['conflict'] ) : 0;
		$resolution = isset( $_POST['resolution'] ) ? sanitize_key( wp_unslash( $_POST['resolution'] ) ) : '';
		$result     = Puente_Conflicts::resolve( $id, $resolution );
		is_wp_error( $result )
			? self::notice( 'error', $result->get_error_message() )
			: self::notice( 'success', 'local' === $resolution ? __( 'Se conservará la versión local: se enviará en la próxima sincronización.', 'puente-sync' ) : __( 'Se aplicó la versión remota.', 'puente-sync' ) );
		self::back( 'conflicts' );
	}

	/** Descarga un lote firmado. */
	public static function handle_export_batch() {
		self::guard( 'export_batch' );
		$id    = isset( $_POST['peer'] ) ? sanitize_text_field( wp_unslash( $_POST['peer'] ) ) : '';
		$batch = Puente_Batch::export( $id );
		if ( is_wp_error( $batch ) ) {
			self::notice( 'error', $batch->get_error_message() );
			self::back( 'sync' );
		}
		nocache_headers();
		header( 'Content-Type: application/json; charset=utf-8' );
		header( 'Content-Disposition: attachment; filename="puente-lote-' . gmdate( 'Ymd-His' ) . '.json"' );
		echo wp_json_encode( $batch, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE ); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- descarga JSON.
		exit;
	}

	/** Importa un lote firmado. */
	public static function handle_import_batch() {
		self::guard( 'import_batch' );
		$file = isset( $_FILES['puente_batch']['tmp_name'] ) ? sanitize_text_field( wp_unslash( $_FILES['puente_batch']['tmp_name'] ) ) : '';
		if ( '' === $file || ! is_uploaded_file( $file ) ) {
			self::notice( 'error', __( 'Selecciona un archivo de lote (.json).', 'puente-sync' ) );
			self::back( 'sync' );
		}
		$result = Puente_Batch::import( (string) file_get_contents( $file ) ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_get_contents_file_get_contents
		is_wp_error( $result )
			? self::notice( 'error', $result->get_error_message() )
			: self::notice( 'success', __( 'Lote importado: ', 'puente-sync' ) . self::describe( $result ) );
		self::back( Puente_Conflicts::count_open() ? 'conflicts' : 'sync' );
	}

	/** Guarda los ajustes. */
	public static function handle_settings() {
		self::guard( 'settings' );
		update_option(
			'puente_settings',
			array(
				'auto_push'      => ! empty( $_POST['auto_push'] ),
				'sync_templates' => ! empty( $_POST['sync_templates'] ),
			),
			false
		);
		self::notice( 'success', __( 'Ajustes guardados.', 'puente-sync' ) );
		self::back( 'settings' );
	}

	// --- Pantalla -------------------------------------------------------------

	/** Pinta la pantalla. */
	public static function render() {
		if ( ! current_user_can( 'manage_options' ) ) {
			return;
		}
		$tabs = array(
			'status'    => __( 'Estado', 'puente-sync' ),
			'link'      => __( 'Enlace', 'puente-sync' ),
			'sync'      => __( 'Sincronización', 'puente-sync' ),
			'conflicts' => sprintf( /* translators: %d: count */ __( 'Conflictos (%d)', 'puente-sync' ), Puente_Conflicts::count_open() ),
			'migration' => __( 'Migración', 'puente-sync' ),
			'settings'  => __( 'Ajustes', 'puente-sync' ),
			'guide'     => __( 'Guía', 'puente-sync' ),
		);
		$tab  = isset( $_GET['tab'] ) ? sanitize_key( wp_unslash( $_GET['tab'] ) ) : 'status'; // phpcs:ignore WordPress.Security.NonceVerification.Recommended
		$tab  = isset( $tabs[ $tab ] ) ? $tab : 'status';

		echo '<div class="wrap puente">';
		echo '<h1>' . esc_html__( 'Puente Sync', 'puente-sync' ) . '</h1>';
		self::render_notice();
		echo '<nav class="nav-tab-wrapper" aria-label="' . esc_attr__( 'Secciones de Puente Sync', 'puente-sync' ) . '">';
		foreach ( $tabs as $id => $label ) {
			printf( '<a href="%1$s" class="nav-tab%2$s"%4$s>%3$s</a>', esc_url( self::tab_url( $id ) ), $id === $tab ? ' nav-tab-active' : '', esc_html( $label ), $id === $tab ? ' aria-current="page"' : '' );
		}
		echo '</nav><div class="puente-panel">';
		call_user_func( array( __CLASS__, 'tab_' . $tab ) );
		echo '</div></div>';
	}

	/** Aviso pendiente. */
	private static function render_notice() {
		$key    = self::NOTICE . get_current_user_id();
		$notice = get_transient( $key );
		if ( ! is_array( $notice ) ) {
			return;
		}
		delete_transient( $key );
		printf( '<div class="notice notice-%1$s is-dismissible"><p>%2$s</p>', esc_attr( $notice['type'] ), esc_html( $notice['message'] ) );
		if ( ! empty( $notice['extra'] ) ) {
			printf( '<p><label for="puente-new-key">%1$s</label><br><textarea id="puente-new-key" class="large-text code" rows="3" readonly onclick="this.select()">%2$s</textarea></p>', esc_html__( 'Clave de enlace:', 'puente-sync' ), esc_textarea( $notice['extra'] ) );
		}
		echo '</div>';
	}

	/**
	 * Campo oculto de acción con nonce.
	 *
	 * @param string $action Acción.
	 */
	private static function form_open( $action, $multipart = false ) {
		printf( '<form method="post" action="%1$s"%2$s>', esc_url( admin_url( 'admin-post.php' ) ), $multipart ? ' enctype="multipart/form-data"' : '' );
		printf( '<input type="hidden" name="action" value="%s">', esc_attr( 'puente_' . $action ) );
		wp_nonce_field( 'puente_' . $action );
	}

	/**
	 * Fecha legible.
	 *
	 * @param int $time Marca de tiempo.
	 */
	private static function when( $time ) {
		return $time ? wp_date( get_option( 'date_format' ) . ' ' . get_option( 'time_format' ), (int) $time ) : __( 'Nunca', 'puente-sync' );
	}

	/** Pestaña Estado. */
	private static function tab_status() {
		$peers = Puente_Peers::all();
		echo '<table class="widefat striped puente-facts"><tbody>';
		printf( '<tr><th scope="row">%1$s</th><td><code>%2$s</code></td></tr>', esc_html__( 'Identificador de este sitio', 'puente-sync' ), esc_html( puente_site_id() ) );
		printf( '<tr><th scope="row">%1$s</th><td>%2$s</td></tr>', esc_html__( 'Versión', 'puente-sync' ), esc_html( PUENTE_VERSION ) );
		printf( '<tr><th scope="row">%1$s</th><td>%2$d</td></tr>', esc_html__( 'Sitios enlazados', 'puente-sync' ), count( $peers ) );
		printf( '<tr><th scope="row">%1$s</th><td>%2$d</td></tr>', esc_html__( 'Conflictos abiertos', 'puente-sync' ), (int) Puente_Conflicts::count_open() );
		printf( '<tr><th scope="row">%1$s</th><td>%2$s</td></tr>', esc_html__( 'Cifrado del secreto', 'puente-sync' ), function_exists( 'openssl_encrypt' ) ? esc_html__( 'AES-256-GCM (OpenSSL)', 'puente-sync' ) : esc_html__( 'Sin OpenSSL: el secreto se guarda sin cifrar', 'puente-sync' ) );
		echo '</tbody></table>';

		echo '<h2>' . esc_html__( 'Actividad reciente', 'puente-sync' ) . '</h2>';
		$log = Puente_Log::all();
		if ( ! $log ) {
			echo '<p>' . esc_html__( 'Todavía no hay actividad.', 'puente-sync' ) . '</p>';
			return;
		}
		echo '<ul class="puente-log">';
		foreach ( array_slice( $log, 0, 20 ) as $entry ) {
			printf( '<li class="puente-log__%1$s"><time>%2$s</time> %3$s</li>', esc_attr( $entry['level'] ), esc_html( self::when( $entry['time'] ) ), esc_html( $entry['message'] ) );
		}
		echo '</ul>';
	}

	/** Pestaña Enlace. */
	private static function tab_link() {
		echo '<div class="puente-columns"><section class="puente-card">';
		echo '<h2>' . esc_html__( '1. En el sitio real: generar clave', 'puente-sync' ) . '</h2>';
		echo '<p>' . esc_html__( 'La clave contiene la dirección de este sitio y un secreto. Caduca a los 15 minutos y solo sirve una vez.', 'puente-sync' ) . '</p>';
		self::form_open( 'generate_key' );
		submit_button( __( 'Generar clave de enlace', 'puente-sync' ), 'secondary', 'submit', false );
		echo '</form></section><section class="puente-card">';
		echo '<h2>' . esc_html__( '2. En el estudio: pegar la clave', 'puente-sync' ) . '</h2>';
		self::form_open( 'pair' );
		echo '<p><label for="puente_key">' . esc_html__( 'Clave de enlace', 'puente-sync' ) . '</label><textarea id="puente_key" name="puente_key" class="large-text code" rows="3" required></textarea></p>';
		submit_button( __( 'Enlazar sitios', 'puente-sync' ), 'primary', 'submit', false );
		echo '</form></section></div>';

		$peers = Puente_Peers::all();
		echo '<h2>' . esc_html__( 'Sitios enlazados', 'puente-sync' ) . '</h2>';
		if ( ! $peers ) {
			echo '<p>' . esc_html__( 'Ninguno todavía.', 'puente-sync' ) . '</p>';
			return;
		}
		echo '<table class="widefat striped"><thead><tr><th>' . esc_html__( 'Sitio', 'puente-sync' ) . '</th><th>' . esc_html__( 'Papel', 'puente-sync' ) . '</th><th>' . esc_html__( 'Enlazado', 'puente-sync' ) . '</th><th></th></tr></thead><tbody>';
		foreach ( $peers as $peer ) {
			echo '<tr><td><strong>' . esc_html( $peer['name'] ? $peer['name'] : $peer['url'] ) . '</strong><br><code>' . esc_html( $peer['url'] ) . '</code></td>';
			echo '<td>' . ( ! empty( $peer['initiator'] ) ? esc_html__( 'Este sitio inicia (estudio)', 'puente-sync' ) : esc_html__( 'El otro sitio inicia', 'puente-sync' ) ) . '</td>';
			echo '<td>' . esc_html( self::when( $peer['paired_at'] ) ) . '</td><td>';
			self::form_open( 'unpair' );
			printf( '<input type="hidden" name="peer" value="%s">', esc_attr( $peer['id'] ) );
			submit_button( __( 'Quitar enlace', 'puente-sync' ), 'link-delete', 'submit', false );
			echo '</form></td></tr>';
		}
		echo '</tbody></table>';
	}

	/** Pestaña Sincronización. */
	private static function tab_sync() {
		$peers = Puente_Peers::all();
		if ( ! $peers ) {
			printf( '<p>%1$s <a href="%2$s">%3$s</a></p>', esc_html__( 'Primero enlaza los dos sitios.', 'puente-sync' ), esc_url( self::tab_url( 'link' ) ), esc_html__( 'Ir a Enlace', 'puente-sync' ) );
			return;
		}
		foreach ( $peers as $peer ) {
			echo '<section class="puente-card">';
			printf( '<h2>%s</h2>', esc_html( $peer['name'] ? $peer['name'] : $peer['url'] ) );
			printf( '<p>%1$s: <strong>%2$d</strong> · %3$s: %4$s</p>', esc_html__( 'Cambios locales pendientes de enviar', 'puente-sync' ), (int) Puente_Journal::pending_count( (int) $peer['last_push_seq'] ), esc_html__( 'Última sincronización', 'puente-sync' ), esc_html( self::when( $peer['last_sync'] ) ) );
			if ( ! empty( $peer['initiator'] ) ) {
				self::form_open( 'sync' );
				printf( '<input type="hidden" name="peer" value="%s">', esc_attr( $peer['id'] ) );
				submit_button( __( 'Sincronizar ahora', 'puente-sync' ), 'primary', 'submit', false );
				echo ' <span class="description">' . esc_html__( 'Recoge los cambios del otro sitio y después envía los de aquí.', 'puente-sync' ) . '</span></form>';
			} else {
				echo '<p class="description">' . esc_html__( 'Este sitio recibe: la sincronización se lanza desde el estudio.', 'puente-sync' ) . '</p>';
			}
			echo '<h3>' . esc_html__( 'Sin red: lote firmado', 'puente-sync' ) . '</h3><div class="puente-columns">';
			self::form_open( 'export_batch' );
			printf( '<input type="hidden" name="peer" value="%s">', esc_attr( $peer['id'] ) );
			submit_button( __( 'Descargar lote (.json)', 'puente-sync' ), 'secondary', 'submit', false );
			echo '</form>';
			self::form_open( 'import_batch', true );
			echo '<label for="puente_batch_' . esc_attr( $peer['id'] ) . '" class="screen-reader-text">' . esc_html__( 'Archivo de lote', 'puente-sync' ) . '</label>';
			echo '<input type="file" accept="application/json,.json" name="puente_batch" id="puente_batch_' . esc_attr( $peer['id'] ) . '" required> ';
			submit_button( __( 'Importar lote', 'puente-sync' ), 'secondary', 'submit', false );
			echo '</form></div></section>';
		}
	}

	/**
	 * Valor de un campo para comparar.
	 *
	 * @param array|null $payload Carga útil.
	 * @param string     $field   Campo.
	 */
	private static function field( $payload, $field ) {
		if ( ! is_array( $payload ) || ! array_key_exists( $field, $payload ) ) {
			return '';
		}
		$value = $payload[ $field ];
		return is_scalar( $value ) ? (string) $value : (string) wp_json_encode( $value, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES );
	}

	/** Pestaña Conflictos (diferencia lado a lado). */
	private static function tab_conflicts() {
		$conflicts = Puente_Conflicts::open();
		if ( ! $conflicts ) {
			echo '<p>' . esc_html__( 'No hay conflictos. Todo está en orden.', 'puente-sync' ) . '</p>';
			return;
		}
		echo '<p>' . esc_html__( 'Estos elementos cambiaron en los dos sitios desde la última sincronización. No se sobrescribió nada: elige qué versión conservar.', 'puente-sync' ) . '</p>';
		foreach ( $conflicts as $conflict ) {
			echo '<section class="puente-card puente-conflict">';
			printf( '<h2>%1$s <span class="puente-type">%2$s</span></h2>', esc_html( $conflict['label'] ), esc_html( $conflict['object_type'] ) );
			echo '<table class="widefat puente-diff"><thead><tr><th>' . esc_html__( 'Campo', 'puente-sync' ) . '</th><th>' . esc_html__( 'Este sitio (local)', 'puente-sync' ) . '</th><th>' . esc_html__( 'El otro sitio (remoto)', 'puente-sync' ) . '</th></tr></thead><tbody>';
			$fields = array_unique( array_merge( array_keys( (array) $conflict['local'] ), array_keys( (array) $conflict['remote'] ) ) );
			foreach ( $fields as $field ) {
				if ( in_array( $field, array( 'hash', 'v', 'uuid', 'type' ), true ) ) {
					continue;
				}
				$local  = self::field( $conflict['local'], $field );
				$remote = self::field( $conflict['remote'], $field );
				if ( $local === $remote ) {
					continue;
				}
				echo '<tr><th scope="row"><code>' . esc_html( $field ) . '</code></th>';
				$diff = wp_text_diff(
					$local,
					$remote,
					array(
						'show_split_view' => true,
					)
				);
				if ( $diff ) {
					echo '<td colspan="2">' . wp_kses_post( $diff ) . '</td>';
				} else {
					printf( '<td><pre>%1$s</pre></td><td><pre>%2$s</pre></td>', esc_html( $local ), esc_html( $remote ) );
				}
				echo '</tr>';
			}
			echo '</tbody></table><div class="puente-actions">';
			foreach ( array( 'local' => __( 'Conservar local', 'puente-sync' ), 'remote' => __( 'Usar remoto', 'puente-sync' ) ) as $resolution => $label ) {
				self::form_open( 'resolve' );
				printf( '<input type="hidden" name="conflict" value="%1$d"><input type="hidden" name="resolution" value="%2$s">', (int) $conflict['id'], esc_attr( $resolution ) );
				submit_button( $label, 'local' === $resolution ? 'primary' : 'secondary', 'submit', false );
				echo '</form>';
			}
			echo '</div></section>';
		}
	}

	/** Pestaña Migración (exportar/importar paquetes por pasos). */
	private static function tab_migration() {
		echo '<div class="puente-columns">';

		echo '<section class="puente-card" id="puente-export"><h2>' . esc_html__( 'Exportar paquete', 'puente-sync' ) . '</h2>';
		echo '<form data-puente-export><fieldset><legend class="screen-reader-text">' . esc_html__( 'Qué incluir', 'puente-sync' ) . '</legend>';
		$options = array(
			'everything' => __( 'Migrarlo todo', 'puente-sync' ),
			'theme'      => __( 'Tema activo (archivos, sin base de datos; incluye el tema padre)', 'puente-sync' ),
			'database'   => __( 'Base de datos (contenido, términos, menús de bloques y opciones básicas)', 'puente-sync' ),
			'media'      => __( 'Archivos de medios (solo junto con la base de datos)', 'puente-sync' ),
		);
		foreach ( $options as $key => $label ) {
			printf( '<p><label><input type="checkbox" name="%1$s" value="1"%3$s> %2$s</label></p>', esc_attr( $key ), esc_html( $label ), 'everything' === $key ? ' checked' : '' );
		}
		echo '</fieldset>';
		submit_button( __( 'Generar paquete', 'puente-sync' ), 'primary', 'submit', false );
		echo '</form><div class="puente-progress" hidden><progress max="100" value="0"></progress> <span class="puente-progress__label"></span></div>';
		echo '<p class="puente-result" aria-live="polite"></p></section>';

		echo '<section class="puente-card" id="puente-import"><h2>' . esc_html__( 'Importar paquete', 'puente-sync' ) . '</h2>';
		echo '<form data-puente-import>';
		echo '<p><label for="puente-package">' . esc_html__( 'Paquete (.zip)', 'puente-sync' ) . '</label><br><input type="file" id="puente-package" accept=".zip,application/zip" required></p>';
		echo '<fieldset><legend>' . esc_html__( 'Modo', 'puente-sync' ) . '</legend>';
		echo '<p><label><input type="radio" name="mode" value="merge" checked> ' . esc_html__( 'Fusionar (por UUID): añade y actualiza sin borrar nada', 'puente-sync' ) . '</label></p>';
		echo '<p><label><input type="radio" name="mode" value="replace"> ' . esc_html__( 'Reemplazar contenido: borra las entradas que no vienen en el paquete (crea antes un respaldo)', 'puente-sync' ) . '</label></p>';
		/* translators: %s: CONFIRMAR */
		echo '<p class="puente-confirm" hidden><label for="puente-confirm">' . esc_html( sprintf( __( 'Escribe %s para reemplazar', 'puente-sync' ), Puente_Migration::CONFIRM ) ) . '</label><br><input type="text" id="puente-confirm" autocomplete="off"></p>';
		echo '</fieldset>';
		submit_button( __( 'Subir e importar', 'puente-sync' ), 'primary', 'submit', false );
		echo '</form><div class="puente-progress" hidden><progress max="100" value="0"></progress> <span class="puente-progress__label"></span></div>';
		echo '<div class="puente-result" aria-live="polite"></div></section>';

		echo '</div><p class="description">' . esc_html__( 'La subida es troceada y reanudable: si se corta, vuelve a elegir el mismo archivo y continuará donde se quedó. Los temas importados se copian con respaldo de lo sobrescrito y no se activan solos.', 'puente-sync' ) . '</p>';
	}

	/** Pestaña Ajustes. */
	private static function tab_settings() {
		$settings = puente_settings();
		self::form_open( 'settings' );
		echo '<table class="form-table" role="presentation"><tbody>';
		printf(
			'<tr><th scope="row">%1$s</th><td><label><input type="checkbox" name="auto_push" value="1"%2$s> %3$s</label></td></tr>',
			esc_html__( 'Envío al publicar', 'puente-sync' ),
			checked( $settings['auto_push'], true, false ),
			esc_html__( 'Enviar los cambios al otro sitio en cuanto se guardan (solo en el sitio que inicia el enlace).', 'puente-sync' )
		);
		printf(
			'<tr><th scope="row">%1$s</th><td><label><input type="checkbox" name="sync_templates" value="1"%2$s> %3$s</label><p class="description">%4$s</p></td></tr>',
			esc_html__( 'Editor del sitio', 'puente-sync' ),
			checked( $settings['sync_templates'], true, false ),
			esc_html__( 'Sincronizar también plantillas, partes y estilos globales.', 'puente-sync' ),
			esc_html__( 'Actívalo en los dos sitios. Solo afecta al tema activo de cada sitio.', 'puente-sync' )
		);
		echo '</tbody></table>';
		submit_button( __( 'Guardar ajustes', 'puente-sync' ) );
		echo '</form>';
	}

	/** Pestaña Guía. */
	private static function tab_guide() {
		$items = array(
			__( 'Qué viaja: entradas, páginas, tipos públicos, términos, medios (en fragmentos de 8 MiB con SHA-256), imagen destacada, bloques reutilizables y menús de bloques. Opcional: plantillas, partes y estilos globales.', 'puente-sync' ),
			__( 'Qué no viaja: usuarios, comentarios, opciones, plugins, temas ni widgets. El contenido nuevo se asigna al primer administrador del sitio que lo recibe.', 'puente-sync' ),
			__( 'Identidad: cada elemento lleva un UUID; los sitios se entienden por UUID, nunca por ID. Las URLs se convierten al dominio de cada sitio, también en datos serializados y bloques.', 'puente-sync' ),
			__( 'Seguridad: cada petición entre sitios va firmada con HMAC-SHA256 (ventana de ±300 s y nonces de un solo uso). El secreto se guarda cifrado si hay OpenSSL.', 'puente-sync' ),
			__( 'Dirección: el estudio (privado) inicia siempre las conexiones. Genera la clave en el sitio real y pégala en el estudio.', 'puente-sync' ),
			__( 'Conflictos: si algo cambió en los dos sitios desde la última sincronización, no se sobrescribe; elige «Conservar local» o «Usar remoto».', 'puente-sync' ),
			__( 'Sin red: descarga un lote firmado en un sitio e impórtalo en el otro.', 'puente-sync' ),
		);
		echo '<ul class="puente-guide">';
		foreach ( $items as $item ) {
			echo '<li>' . esc_html( $item ) . '</li>';
		}
		echo '</ul>';
	}
}
