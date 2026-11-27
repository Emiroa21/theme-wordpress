<?php
/**
 * Plugin Name:       Puente Sync
 * Description:       Sincronización bidireccional por UUID entre dos sitios WordPress (estudio ↔ sitio real), con firma HMAC, conflictos visibles y lotes firmados sin red.
 * Version:           1.1.0
 * Requires at least: 6.6
 * Requires PHP:      7.4
 * Author:            Studio
 * License:           GPL-2.0-or-later
 * License URI:       https://www.gnu.org/licenses/gpl-2.0.html
 * Text Domain:       puente-sync
 *
 * @package PuenteSync
 */

defined( 'ABSPATH' ) || exit;

define( 'PUENTE_VERSION', '1.1.0' );
define( 'PUENTE_DB_VERSION', '1' );
define( 'PUENTE_FILE', __FILE__ );
define( 'PUENTE_DIR', plugin_dir_path( __FILE__ ) );
define( 'PUENTE_URL', plugin_dir_url( __FILE__ ) );

/** Ventana de validez de una firma (segundos, ±). */
define( 'PUENTE_SIGNATURE_WINDOW', 300 );
/** Tamaño de cada fragmento de medios (bytes). */
define( 'PUENTE_CHUNK_SIZE', 8 * 1024 * 1024 );
/** Caducidad de una clave de enlace (segundos). */
define( 'PUENTE_PAIRING_TTL', 15 * MINUTE_IN_SECONDS );

require_once PUENTE_DIR . 'includes/functions.php';
require_once PUENTE_DIR . 'includes/class-puente-schema.php';
require_once PUENTE_DIR . 'includes/class-puente-log.php';
require_once PUENTE_DIR . 'includes/class-puente-identity.php';
require_once PUENTE_DIR . 'includes/class-puente-urls.php';
require_once PUENTE_DIR . 'includes/class-puente-serializer.php';
require_once PUENTE_DIR . 'includes/class-puente-journal.php';
require_once PUENTE_DIR . 'includes/class-puente-tracker.php';
require_once PUENTE_DIR . 'includes/class-puente-crypto.php';
require_once PUENTE_DIR . 'includes/class-puente-peers.php';
require_once PUENTE_DIR . 'includes/class-puente-media.php';
require_once PUENTE_DIR . 'includes/class-puente-applier.php';
require_once PUENTE_DIR . 'includes/class-puente-conflicts.php';
require_once PUENTE_DIR . 'includes/class-puente-client.php';
require_once PUENTE_DIR . 'includes/class-puente-sync.php';
require_once PUENTE_DIR . 'includes/class-puente-batch.php';
require_once PUENTE_DIR . 'includes/class-puente-migration.php';
require_once PUENTE_DIR . 'includes/class-puente-rest.php';

if ( is_admin() ) {
	require_once PUENTE_DIR . 'admin/class-puente-admin.php';
}

register_activation_hook( __FILE__, array( 'Puente_Schema', 'install' ) );

add_action( 'plugins_loaded', array( 'Puente_Schema', 'maybe_upgrade' ) );
add_action( 'init', array( 'Puente_Tracker', 'register' ) );
add_action( 'rest_api_init', array( 'Puente_Rest', 'register_routes' ) );
add_action( 'init', 'puente_load_textdomain' );

if ( is_admin() ) {
	add_action( 'init', array( 'Puente_Admin', 'register' ) );
}

/**
 * Traducciones.
 */
function puente_load_textdomain() {
	load_plugin_textdomain( 'puente-sync', false, dirname( plugin_basename( PUENTE_FILE ) ) . '/languages' );
}
