<?php
/**
 * Plugin Name:       Studio Blocks
 * Description:       Bloques y lógica del sitio que no deben depender del tema.
 * Version:           0.2.0
 * Requires at least: 6.6
 * Requires PHP:      7.4
 * Author:            Studio
 * License:           GPL-2.0-or-later
 * License URI:       https://www.gnu.org/licenses/gpl-2.0.html
 * Text Domain:       studio-blocks
 *
 * @package StudioBlocks
 */

defined( 'ABSPATH' ) || exit;

define( 'STUDIO_BLOCKS_VERSION', '0.2.0' );
define( 'STUDIO_BLOCKS_DIR', plugin_dir_path( __FILE__ ) );

/**
 * Registra los bloques:
 * - blocks/*: bloques sin compilación (JavaScript plano con los globales wp.*).
 * - build/*: bloques compilados con el pipeline opcional (@wordpress/scripts),
 *   solo si existe la carpeta build (no se versiona; se genera con `npm run build`).
 */
function studio_blocks_register() {
	$directories = array_merge(
		(array) glob( STUDIO_BLOCKS_DIR . 'blocks/*', GLOB_ONLYDIR ),
		(array) glob( STUDIO_BLOCKS_DIR . 'build/*', GLOB_ONLYDIR )
	);
	foreach ( $directories as $directory ) {
		if ( is_string( $directory ) && is_file( $directory . '/block.json' ) ) {
			register_block_type( $directory );
		}
	}
}
add_action( 'init', 'studio_blocks_register' );

/**
 * Traducciones de los scripts del editor.
 */
function studio_blocks_load_textdomain() {
	load_plugin_textdomain( 'studio-blocks', false, dirname( plugin_basename( __FILE__ ) ) . '/languages' );
}
add_action( 'init', 'studio_blocks_load_textdomain', 5 );
