<?php
/**
 * Sustituye la contraseña de instalación del administrador por una aleatoria
 * de 384 bits antes de aceptar tráfico. La contraseña se genera aquí y nunca se
 * devuelve, se imprime ni se registra. El acceso es por /api/studio/login.
 *
 * @package StudioRuntime
 */

declare(strict_types=1);

require __DIR__ . '/lib/bootstrap.php';

studio_runtime_load_wordpress();

$studio_rotated = 0;
$studio_admins  = get_users(
	array(
		'role'    => 'administrator',
		'orderby' => 'ID',
		'order'   => 'ASC',
		'fields'  => array( 'ID', 'user_pass' ),
	)
);

foreach ( $studio_admins as $studio_admin ) {
	// Contraseña predeterminada del instalador de Playground.
	if ( wp_check_password( 'password', $studio_admin->user_pass, (int) $studio_admin->ID ) ) {
		wp_set_password( bin2hex( random_bytes( 48 ) ), (int) $studio_admin->ID );
		++$studio_rotated;
	}
}

studio_runtime_finish( array( 'rotated' => $studio_rotated ) );
