<?php
/**
 * Registro breve de actividad (últimas 50 entradas) para la pestaña Estado.
 *
 * @package PuenteSync
 */

defined( 'ABSPATH' ) || exit;

/**
 * Actividad.
 */
final class Puente_Log {

	const OPTION = 'puente_log';
	const MAX    = 50;

	/**
	 * @param string $level   info|warning|error.
	 * @param string $message Mensaje (texto plano).
	 */
	public static function add( $level, $message ) {
		$log = get_option( self::OPTION, array() );
		$log = is_array( $log ) ? $log : array();
		array_unshift(
			$log,
			array(
				'time'    => time(),
				'level'   => in_array( $level, array( 'info', 'warning', 'error' ), true ) ? $level : 'info',
				'message' => wp_strip_all_tags( (string) $message ),
			)
		);
		update_option( self::OPTION, array_slice( $log, 0, self::MAX ), false );
	}

	/** @return array<int, array{time:int, level:string, message:string}> */
	public static function all() {
		$log = get_option( self::OPTION, array() );
		return is_array( $log ) ? $log : array();
	}
}
