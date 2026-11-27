<?php
/**
 * Acceso rápido del estudio: genera las cookies de autenticación estándar de
 * WordPress para el primer administrador. Solo lo invoca la API en modo
 * desarrollo tras comprobar el origen; nunca usa ni revela la contraseña.
 *
 * @package StudioRuntime
 */

declare(strict_types=1);

require __DIR__ . '/lib/bootstrap.php';

studio_runtime_load_wordpress();

$studio_admin_ids = get_users(
	array(
		'role'    => 'administrator',
		'orderby' => 'ID',
		'order'   => 'ASC',
		'number'  => 1,
		'fields'  => 'ID',
	)
);
if ( empty( $studio_admin_ids ) ) {
	studio_runtime_fail( 'El sitio no tiene ningún administrador.', 'RUNTIME_ERROR' );
}

$studio_user_id    = (int) $studio_admin_ids[0];
$studio_expiration = time() + 2 * DAY_IN_SECONDS;
$studio_secure     = 'https' === wp_parse_url( home_url(), PHP_URL_SCHEME );
$studio_token      = WP_Session_Tokens::get_instance( $studio_user_id )->create( $studio_expiration );

$studio_auth_name   = $studio_secure ? SECURE_AUTH_COOKIE : AUTH_COOKIE;
$studio_auth_value  = wp_generate_auth_cookie( $studio_user_id, $studio_expiration, $studio_secure ? 'secure_auth' : 'auth', $studio_token );
$studio_login_value = wp_generate_auth_cookie( $studio_user_id, $studio_expiration, 'logged_in', $studio_token );

$studio_cookies = array(
	array(
		'name'  => $studio_auth_name,
		'value' => $studio_auth_value,
		'path'  => ADMIN_COOKIE_PATH,
	),
	array(
		'name'  => $studio_auth_name,
		'value' => $studio_auth_value,
		'path'  => PLUGINS_COOKIE_PATH,
	),
	array(
		'name'  => LOGGED_IN_COOKIE,
		'value' => $studio_login_value,
		'path'  => COOKIEPATH,
	),
);
if ( COOKIEPATH !== SITECOOKIEPATH ) {
	$studio_cookies[] = array(
		'name'  => LOGGED_IN_COOKIE,
		'value' => $studio_login_value,
		'path'  => SITECOOKIEPATH,
	);
}

studio_runtime_finish(
	array(
		'cookies'  => $studio_cookies,
		'expires'  => $studio_expiration,
		'secure'   => $studio_secure,
		'adminUrl' => admin_url( '/' ),
	)
);
