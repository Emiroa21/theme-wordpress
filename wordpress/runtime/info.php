<?php
/**
 * Versiones y estado básico del sitio para el panel del estudio.
 *
 * @package StudioRuntime
 */

declare(strict_types=1);

require __DIR__ . '/lib/bootstrap.php';

studio_runtime_load_wordpress();

$studio_theme = wp_get_theme();

studio_runtime_finish(
	array(
		'php'        => PHP_VERSION,
		'wordpress'  => get_bloginfo( 'version' ),
		'theme'      => $studio_theme->get_stylesheet(),
		'themeName'  => $studio_theme->get( 'Name' ),
		'blockTheme' => $studio_theme->is_block_theme(),
		'plugins'    => array_values( (array) get_option( 'active_plugins', array() ) ),
		'seededAt'   => get_option( 'studio_seeded_at', null ),
	)
);
