<?php
/**
 * Reemplazo seguro de URLs entre sitios.
 *
 * Las URLs del sitio se convierten en marcadores al exportar y en las URLs del
 * destino al aplicar. Se trabaja sobre valores ya deserializados (arrays de
 * metadatos, atributos JSON de bloques), así que nunca se rompe la longitud de
 * una cadena serializada de PHP.
 *
 * @package PuenteSync
 */

defined( 'ABSPATH' ) || exit;

/**
 * URLs portables.
 */
final class Puente_Urls {

	const CONTENT_TOKEN = '{{puente:content_url}}';
	const HOME_TOKEN    = '{{puente:home_url}}';

	/**
	 * Pares [buscar => reemplazar] del sitio actual, de lo más específico a lo más general.
	 *
	 * @param bool $to_tokens true: URL → marcador; false: marcador → URL.
	 * @return array<string, string>
	 */
	public static function map( $to_tokens ) {
		$content = untrailingslashit( content_url() );
		$home    = untrailingslashit( home_url() );
		// La forma escapada de JSON (http:\/\/…) necesita su propio marcador para volver igual.
		$pairs = array(
			$content                            => self::CONTENT_TOKEN,
			str_replace( '/', '\\/', $content ) => '{{puente:content_url_json}}',
			$home                               => self::HOME_TOKEN,
			str_replace( '/', '\\/', $home )    => '{{puente:home_url_json}}',
		);
		return $to_tokens ? $pairs : array_flip( $pairs );
	}

	/**
	 * Aplica el reemplazo a cadenas, arrays y objetos recursivamente.
	 *
	 * @param mixed                 $value Valor.
	 * @param array<string, string> $pairs Pares buscar → reemplazar.
	 * @return mixed
	 */
	public static function replace( $value, array $pairs ) {
		if ( is_string( $value ) ) {
			if ( is_serialized( $value ) ) {
				$data = @unserialize( $value, array( 'allowed_classes' => false ) ); // phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.serialize_unserialize,WordPress.PHP.NoSilencedErrors.Discouraged
				if ( false !== $data || 'b:0;' === $value ) {
					return serialize( self::replace( $data, $pairs ) ); // phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.serialize_serialize
				}
			}
			return strtr( $value, $pairs );
		}
		if ( is_array( $value ) ) {
			$result = array();
			foreach ( $value as $key => $item ) {
				$result[ is_string( $key ) ? strtr( $key, $pairs ) : $key ] = self::replace( $item, $pairs );
			}
			return $result;
		}
		return $value;
	}

	/** @param mixed $value Valor. @return mixed */
	public static function to_tokens( $value ) {
		return self::replace( $value, self::map( true ) );
	}

	/** @param mixed $value Valor. @return mixed */
	public static function from_tokens( $value ) {
		return self::replace( $value, self::map( false ) );
	}
}
