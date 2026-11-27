<?php
/**
 * API REST (puente/v1).
 *
 * - Entre sitios (firma HMAC obligatoria): pair/confirm, changes, apply, media, ping.
 * - Administración (cookie + nonce de WordPress, manage_options): admin/*.
 *
 * @package PuenteSync
 */

defined( 'ABSPATH' ) || exit;

/**
 * Rutas REST.
 */
final class Puente_Rest {

	const NS = 'puente/v1';

	/**
	 * Registra las rutas.
	 */
	public static function register_routes() {
		$signed = array( __CLASS__, 'verify_peer' );
		$admin  = array( __CLASS__, 'can_manage' );

		register_rest_route( self::NS, '/pair/confirm', array( 'methods' => 'POST', 'callback' => array( __CLASS__, 'pair_confirm' ), 'permission_callback' => array( __CLASS__, 'verify_pairing' ) ) );
		register_rest_route( self::NS, '/ping', array( 'methods' => 'GET', 'callback' => array( __CLASS__, 'ping' ), 'permission_callback' => $signed ) );
		register_rest_route( self::NS, '/changes', array( 'methods' => 'GET', 'callback' => array( __CLASS__, 'changes' ), 'permission_callback' => $signed ) );
		register_rest_route( self::NS, '/apply', array( 'methods' => 'POST', 'callback' => array( __CLASS__, 'apply' ), 'permission_callback' => $signed ) );
		register_rest_route( self::NS, '/media', array( array( 'methods' => 'GET', 'callback' => array( __CLASS__, 'media_read' ), 'permission_callback' => $signed ), array( 'methods' => 'POST', 'callback' => array( __CLASS__, 'media_write' ), 'permission_callback' => $signed ) ) );

		register_rest_route( self::NS, '/admin/status', array( 'methods' => 'GET', 'callback' => array( __CLASS__, 'admin_status' ), 'permission_callback' => $admin ) );
		register_rest_route( self::NS, '/admin/pairing-key', array( 'methods' => 'POST', 'callback' => array( __CLASS__, 'admin_pairing_key' ), 'permission_callback' => $admin ) );
		register_rest_route( self::NS, '/admin/pair', array( 'methods' => 'POST', 'callback' => array( __CLASS__, 'admin_pair' ), 'permission_callback' => $admin ) );
		register_rest_route( self::NS, '/admin/peers/(?P<id>[0-9a-f-]{36})', array( 'methods' => 'DELETE', 'callback' => array( __CLASS__, 'admin_unpair' ), 'permission_callback' => $admin ) );
		register_rest_route( self::NS, '/admin/sync', array( 'methods' => 'POST', 'callback' => array( __CLASS__, 'admin_sync' ), 'permission_callback' => $admin ) );
		register_rest_route( self::NS, '/admin/conflicts', array( 'methods' => 'GET', 'callback' => array( __CLASS__, 'admin_conflicts' ), 'permission_callback' => $admin ) );
		register_rest_route( self::NS, '/admin/conflicts/(?P<id>\d+)/resolve', array( 'methods' => 'POST', 'callback' => array( __CLASS__, 'admin_resolve' ), 'permission_callback' => $admin ) );
		register_rest_route( self::NS, '/admin/batch/export', array( 'methods' => 'GET', 'callback' => array( __CLASS__, 'admin_batch_export' ), 'permission_callback' => $admin ) );
		register_rest_route( self::NS, '/admin/batch/import', array( 'methods' => 'POST', 'callback' => array( __CLASS__, 'admin_batch_import' ), 'permission_callback' => $admin ) );
		register_rest_route( self::NS, '/admin/settings', array( 'methods' => 'POST', 'callback' => array( __CLASS__, 'admin_settings' ), 'permission_callback' => $admin ) );

		register_rest_route( self::NS, '/admin/migration/export', array( 'methods' => 'POST', 'callback' => array( __CLASS__, 'migration_export' ), 'permission_callback' => $admin ) );
		register_rest_route( self::NS, '/admin/migration/export/(?P<job>[0-9a-f-]{36})/step', array( 'methods' => 'POST', 'callback' => array( __CLASS__, 'migration_export_step' ), 'permission_callback' => $admin ) );
		register_rest_route( self::NS, '/admin/migration/download/(?P<job>[0-9a-f-]{36})', array( 'methods' => 'GET', 'callback' => array( __CLASS__, 'migration_download' ), 'permission_callback' => $admin ) );
		register_rest_route( self::NS, '/admin/migration/upload', array( 'methods' => 'POST', 'callback' => array( __CLASS__, 'migration_upload' ), 'permission_callback' => $admin ) );
		register_rest_route( self::NS, '/admin/migration/import', array( 'methods' => 'POST', 'callback' => array( __CLASS__, 'migration_import' ), 'permission_callback' => $admin ) );
		register_rest_route( self::NS, '/admin/migration/import/(?P<job>[0-9a-f-]{36})/step', array( 'methods' => 'POST', 'callback' => array( __CLASS__, 'migration_import_step' ), 'permission_callback' => $admin ) );
	}

	/** Permiso de administración. */
	public static function can_manage() {
		return current_user_can( 'manage_options' );
	}

	/**
	 * Firma HMAC de un sitio emparejado.
	 *
	 * @param WP_REST_Request $request Petición.
	 * @return true|WP_Error
	 */
	public static function verify_peer( $request ) {
		$site = Puente_Crypto::verify( $request, array( 'Puente_Peers', 'secret' ) );
		if ( is_wp_error( $site ) ) {
			return $site;
		}
		$request->set_param( '_puente_site', $site );
		if ( ! defined( 'PUENTE_DOING_REMOTE' ) ) {
			define( 'PUENTE_DOING_REMOTE', true );
		}
		return true;
	}

	/**
	 * Confirmación de enlace: firmada con el secreto de la clave pendiente, con límite de intentos.
	 *
	 * @param WP_REST_Request $request Petición.
	 * @return true|WP_Error
	 */
	public static function verify_pairing( $request ) {
		if ( Puente_Peers::rate_limited() ) {
			return new WP_Error( 'puente_rate_limited', __( 'Demasiados intentos de enlace. Espera 10 minutos.', 'puente-sync' ), array( 'status' => 429 ) );
		}
		$pending = Puente_Peers::pending_secret();
		if ( null === $pending ) {
			return new WP_Error( 'puente_no_pending', __( 'No hay ninguna clave de enlace vigente en este sitio.', 'puente-sync' ), array( 'status' => 401 ) );
		}
		$site = Puente_Crypto::verify(
			$request,
			static function () use ( $pending ) {
				return $pending;
			}
		);
		if ( is_wp_error( $site ) ) {
			return $site;
		}
		$request->set_param( '_puente_site', $site );
		return true;
	}

	/**
	 * @param WP_REST_Request $request Petición.
	 */
	public static function pair_confirm( $request ) {
		$site = (string) $request->get_param( '_puente_site' );
		$body = (array) $request->get_json_params();
		if ( ( $body['site'] ?? '' ) !== $site || ! puente_is_http_url( (string) ( $body['rest'] ?? '' ) ) ) {
			return new WP_Error( 'puente_pair_body', __( 'Datos de enlace incoherentes.', 'puente-sync' ), array( 'status' => 400 ) );
		}
		$secret = Puente_Peers::pending_secret();
		Puente_Peers::consume_pending();
		Puente_Peers::save(
			array(
				'id'            => $site,
				'name'          => sanitize_text_field( (string) ( $body['name'] ?? '' ) ),
				'url'           => esc_url_raw( (string) ( $body['url'] ?? '' ) ),
				'rest'          => esc_url_raw( (string) $body['rest'] ),
				'secret'        => Puente_Crypto::encrypt_secret( (string) $secret ),
				'paired_at'     => time(),
				'initiator'     => false,
				'last_pull_seq' => 0,
				'last_push_seq' => 0,
				'last_sync'     => 0,
			)
		);
		Puente_Log::add( 'info', sprintf( /* translators: %s: site */ __( 'Enlace confirmado con «%s».', 'puente-sync' ), sanitize_text_field( (string) ( $body['name'] ?? $site ) ) ) );
		return array(
			'site'    => puente_site_id(),
			'name'    => get_bloginfo( 'name' ),
			'version' => PUENTE_VERSION,
		);
	}

	/** Comprobación de conexión. */
	public static function ping() {
		return array(
			'site'    => puente_site_id(),
			'version' => PUENTE_VERSION,
			'time'    => time(),
		);
	}

	/**
	 * Cambios locales posteriores a una secuencia.
	 *
	 * @param WP_REST_Request $request Petición.
	 */
	public static function changes( $request ) {
		$since   = max( 0, (int) $request->get_param( 'since' ) );
		$limit   = min( 100, max( 1, (int) ( $request->get_param( 'limit' ) ? $request->get_param( 'limit' ) : 25 ) ) );
		$changes = Puente_Journal::since( $since, $limit );
		$items   = array();
		$cursor  = $since;
		foreach ( $changes as $change ) {
			$cursor = max( $cursor, (int) $change['seq'] );
			$item   = Puente_Journal::to_item( $change );
			if ( null !== $item ) {
				$items[] = $item;
			}
		}
		return array(
			'items'  => $items,
			// Última secuencia examinada: el estudio avanza con ella aunque algún cambio ya no aplique.
			'cursor' => $cursor,
			'more'   => count( $changes ) >= $limit,
			'latest' => Puente_Journal::latest_seq(),
		);
	}

	/**
	 * Aplica un lote de cambios enviados por el estudio.
	 *
	 * @param WP_REST_Request $request Petición.
	 */
	public static function apply( $request ) {
		$site  = (string) $request->get_param( '_puente_site' );
		$items = (array) ( $request->get_json_params()['items'] ?? array() );
		if ( count( $items ) > 100 ) {
			return new WP_Error( 'puente_batch_too_big', __( 'Demasiados elementos en un envío.', 'puente-sync' ), array( 'status' => 413 ) );
		}
		$results = array();
		$retry   = array();
		foreach ( $items as $item ) {
			if ( ! is_array( $item ) ) {
				continue;
			}
			$result = Puente_Applier::apply( $item, ! empty( $item['force'] ) );
			if ( 'conflict' === $result['status'] ) {
				$result['remote'] = $result['local'] ?? null; // Para el estudio, la versión de aquí es la remota.
				unset( $result['local'] );
				Puente_Log::add( 'warning', sprintf( /* translators: %s: title */ __( 'Conflicto al recibir «%s» (se resuelve desde el estudio).', 'puente-sync' ), Puente_Conflicts::label( $item['payload'] ?? null, null ) ) );
			}
			if ( ! empty( $result['unresolved'] ) ) {
				$retry[] = $item;
			}
			$results[] = $result;
		}
		foreach ( $retry as $item ) {
			Puente_Applier::apply( $item, true );
		}
		Puente_Peers::update( $site, array( 'last_sync' => time() ) );
		return array( 'results' => $results );
	}

	/**
	 * @param WP_REST_Request $request Petición.
	 */
	public static function media_read( $request ) {
		return Puente_Media::read_chunk( (string) $request->get_param( 'uuid' ), (int) $request->get_param( 'offset' ) );
	}

	/**
	 * @param WP_REST_Request $request Petición.
	 */
	public static function media_write( $request ) {
		$body = (array) $request->get_json_params();
		$data = base64_decode( (string) ( $body['data'] ?? '' ), true ); // phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.obfuscation_base64_decode
		if ( false === $data ) {
			return new WP_Error( 'puente_media_data', __( 'Fragmento mal codificado.', 'puente-sync' ), array( 'status' => 400 ) );
		}
		return Puente_Media::receive_chunk( (string) ( $body['sha256'] ?? '' ), (int) ( $body['size'] ?? 0 ), (int) ( $body['offset'] ?? 0 ), $data );
	}

	/** Estado para el panel de administración y las pruebas. */
	public static function admin_status() {
		$peers = array();
		foreach ( Puente_Peers::all() as $peer ) {
			unset( $peer['secret'] );
			$peer['pending'] = Puente_Journal::pending_count( (int) $peer['last_push_seq'] );
			$peers[]         = $peer;
		}
		return array(
			'site'      => puente_site_id(),
			'version'   => PUENTE_VERSION,
			'peers'     => $peers,
			'conflicts' => Puente_Conflicts::count_open(),
			'latest'    => Puente_Journal::latest_seq(),
			'settings'  => puente_settings(),
			'log'       => array_slice( Puente_Log::all(), 0, 20 ),
		);
	}

	/** Genera una clave de enlace. */
	public static function admin_pairing_key() {
		return Puente_Peers::create_pairing_key();
	}

	/**
	 * @param WP_REST_Request $request Petición.
	 */
	public static function admin_pair( $request ) {
		$peer = Puente_Peers::pair_with_key( (string) $request->get_param( 'key' ) );
		if ( is_wp_error( $peer ) ) {
			return $peer;
		}
		unset( $peer['secret'] );
		return $peer;
	}

	/**
	 * @param WP_REST_Request $request Petición.
	 */
	public static function admin_unpair( $request ) {
		Puente_Peers::delete( (string) $request['id'] );
		Puente_Log::add( 'info', __( 'Enlace eliminado.', 'puente-sync' ) );
		return array( 'deleted' => true );
	}

	/**
	 * @param WP_REST_Request $request Petición.
	 */
	public static function admin_sync( $request ) {
		$peer_id = (string) $request->get_param( 'peer' );
		if ( ! Puente_Peers::get( $peer_id ) ) {
			return new WP_Error( 'puente_peer', __( 'Sitio no emparejado.', 'puente-sync' ), array( 'status' => 404 ) );
		}
		$result = Puente_Sync::sync_now( $peer_id );
		foreach ( $result as $key => $value ) {
			if ( is_wp_error( $value ) ) {
				$result[ $key ] = array( 'error' => $value->get_error_message() );
			}
		}
		return $result;
	}

	/** Conflictos abiertos. */
	public static function admin_conflicts() {
		return Puente_Conflicts::open();
	}

	/**
	 * @param WP_REST_Request $request Petición.
	 */
	public static function admin_resolve( $request ) {
		$result = Puente_Conflicts::resolve( (int) $request['id'], (string) $request->get_param( 'resolution' ) );
		return is_wp_error( $result ) ? $result : array( 'resolved' => true );
	}

	/**
	 * @param WP_REST_Request $request Petición.
	 */
	public static function admin_batch_export( $request ) {
		return Puente_Batch::export( (string) $request->get_param( 'peer' ) );
	}

	/**
	 * @param WP_REST_Request $request Petición.
	 */
	public static function admin_batch_import( $request ) {
		return Puente_Batch::import( $request->get_body() );
	}

	/**
	 * @param WP_REST_Request $request Petición.
	 */
	public static function admin_settings( $request ) {
		$settings = puente_settings();
		foreach ( array( 'auto_push', 'sync_templates' ) as $key ) {
			if ( null !== $request->get_param( $key ) ) {
				$settings[ $key ] = rest_sanitize_boolean( $request->get_param( $key ) );
			}
		}
		update_option( 'puente_settings', $settings, false );
		return $settings;
	}

	/**
	 * @param WP_REST_Request $request Petición.
	 */
	public static function migration_export( $request ) {
		return Puente_Migration::start_export( (array) $request->get_json_params() );
	}

	/**
	 * @param WP_REST_Request $request Petición.
	 */
	public static function migration_export_step( $request ) {
		return Puente_Migration::export_step( (string) $request['job'] );
	}

	/**
	 * @param WP_REST_Request $request Petición.
	 */
	public static function migration_download( $request ) {
		Puente_Migration::send_package( (string) $request['job'] );
	}

	/**
	 * Fragmento de un paquete (subida troceada y reanudable).
	 *
	 * @param WP_REST_Request $request Petición.
	 */
	public static function migration_upload( $request ) {
		return self::media_write( $request );
	}

	/**
	 * @param WP_REST_Request $request Petición.
	 */
	public static function migration_import( $request ) {
		$body = (array) $request->get_json_params();
		return Puente_Migration::start_import( (string) ( $body['sha256'] ?? '' ), (string) ( $body['mode'] ?? 'merge' ), (string) ( $body['confirm'] ?? '' ) );
	}

	/**
	 * @param WP_REST_Request $request Petición.
	 */
	public static function migration_import_step( $request ) {
		return Puente_Migration::import_step( (string) $request['job'] );
	}
}
