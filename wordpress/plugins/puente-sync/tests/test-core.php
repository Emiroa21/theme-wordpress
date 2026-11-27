<?php
/**
 * Pruebas puras: hash canónico, URLs, referencias, firma, nonces, secreto,
 * emparejamiento y límite de intentos.
 *
 * @package PuenteSync
 */

require __DIR__ . '/bootstrap.php';

puente_test(
	'hash canónico independiente del orden de las claves',
	static function () {
		$a = array( 'b' => 1, 'a' => array( 'y' => 2, 'x' => array( 3, 4 ) ) );
		$b = array( 'a' => array( 'x' => array( 3, 4 ), 'y' => 2 ), 'b' => 1 );
		puente_assert_same( puente_payload_hash( $a ), puente_payload_hash( $b ), 'mismo contenido, mismo hash' );
		puente_assert( puente_payload_hash( $a ) !== puente_payload_hash( array( 'b' => 1, 'a' => array( 'y' => 2, 'x' => array( 4, 3 ) ) ) ), 'el orden de las listas sí importa' );
		puente_assert_same( puente_payload_hash( $a ), puente_payload_hash( array_merge( $a, array( 'hash' => 'x' ) ) ), 'el campo hash no entra en el hash' );
	}
);

puente_test(
	'reemplazo de URLs en texto, JSON escapado y datos serializados',
	static function () {
		$home       = untrailingslashit( home_url() );
		$value      = array(
			'html'       => '<a href="' . $home . '/contacto/">x</a>',
			'json'       => '{"url":"' . str_replace( '/', '\\/', $home ) . '\/a"}',
			'serialized' => serialize( array( 'img' => content_url( 'uploads/a.jpg' ) ) ), // phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.serialize_serialize
		);
		$tokens     = Puente_Urls::to_tokens( $value );
		puente_assert( false === strpos( wp_json_encode( $tokens ), 'localhost' ), 'no quedan URLs del sitio' );
		$restored = Puente_Urls::from_tokens( $tokens );
		puente_assert_same( $value, $restored, 'ida y vuelta sin pérdidas' );
		$data = unserialize( $restored['serialized'] ); // phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.serialize_unserialize
		puente_assert_same( content_url( 'uploads/a.jpg' ), $data['img'], 'la cadena serializada sigue siendo válida' );
	}
);

puente_test(
	'referencias de bloques: IDs locales ↔ UUID',
	static function () {
		$image = wp_insert_post(
			array(
				'post_type'   => 'attachment',
				'post_title'  => 'Imagen',
				'post_status' => 'inherit',
			)
		);
		$block = wp_insert_post(
			array(
				'post_type'   => 'wp_block',
				'post_title'  => 'Reutilizable',
				'post_status' => 'publish',
			)
		);
		$content = '<!-- wp:image {"id":' . $image . ',"sizeSlug":"large","style":{"border":{"radius":"4px"}}} --><figure class="wp-block-image"><img class="wp-image-' . $image . '"/></figure><!-- /wp:image --><!-- wp:block {"ref":' . $block . '} /-->';
		$tokens  = Puente_Serializer::tokenize_refs( $content );
		puente_assert( false === strpos( $tokens, '"id":' . $image ) && false === strpos( $tokens, 'wp-image-' . $image . '"' ), 'los IDs se sustituyen' );
		puente_assert( false !== strpos( $tokens, Puente_Identity::post_uuid( $block ) ), 'la referencia usa el UUID' );
		$missing = array();
		puente_assert_same( $content, Puente_Serializer::resolve_refs( $tokens, $missing ), 'se restauran los IDs' );
		puente_assert_same( array(), $missing, 'sin referencias perdidas' );
	}
);

puente_test(
	'firma HMAC: válida, alterada, caducada y repetida',
	static function () {
		$peer   = wp_generate_uuid4();
		$secret = bin2hex( random_bytes( 32 ) );
		Puente_Peers::save( array( 'id' => $peer, 'secret' => Puente_Crypto::encrypt_secret( $secret ), 'name' => 'x', 'url' => '', 'rest' => '', 'initiator' => false, 'last_pull_seq' => 0, 'last_push_seq' => 0, 'last_sync' => 0, 'paired_at' => 0 ) );
		$make = static function ( $headers ) {
			$request = new WP_REST_Request( 'GET', '/puente/v1/changes' );
			$request->set_query_params( array( 'since' => '3', 'limit' => '10' ) );
			foreach ( $headers as $name => $value ) {
				$request->set_header( $name, $value );
			}
			return $request;
		};
		$route   = Puente_Crypto::canonical_route( '/puente/v1/changes', array( 'limit' => '10', 'since' => '3' ) );
		$headers = Puente_Crypto::headers( $peer, $secret, 'GET', $route, '' );
		puente_assert_same( $peer, Puente_Crypto::verify( $make( $headers ), array( 'Puente_Peers', 'secret' ) ), 'firma válida' );

		$replay = Puente_Crypto::verify( $make( $headers ), array( 'Puente_Peers', 'secret' ) );
		puente_assert( is_wp_error( $replay ) && 'puente_replay' === $replay->get_error_code(), 'nonce de un solo uso' );

		$tampered                         = Puente_Crypto::headers( $peer, $secret, 'GET', $route, '' );
		$tampered['X-Puente-Signature'][0] = '0' === $tampered['X-Puente-Signature'][0] ? '1' : '0';
		$bad                              = Puente_Crypto::verify( $make( $tampered ), array( 'Puente_Peers', 'secret' ) );
		puente_assert( is_wp_error( $bad ) && 'puente_bad_signature' === $bad->get_error_code(), 'firma alterada rechazada' );

		$other_query = Puente_Crypto::headers( $peer, $secret, 'GET', Puente_Crypto::canonical_route( '/puente/v1/changes', array( 'since' => '0', 'limit' => '10' ) ), '' );
		$moved       = Puente_Crypto::verify( $make( $other_query ), array( 'Puente_Peers', 'secret' ) );
		puente_assert( is_wp_error( $moved ), 'la consulta forma parte de la firma' );

		$old                        = Puente_Crypto::headers( $peer, $secret, 'GET', $route, '' );
		$old['X-Puente-Timestamp']  = (string) ( time() - 301 );
		$old['X-Puente-Signature']  = Puente_Crypto::sign( $secret, 'GET', $route, time() - 301, $old['X-Puente-Nonce'], '' );
		$expired                    = Puente_Crypto::verify( $make( $old ), array( 'Puente_Peers', 'secret' ) );
		puente_assert( is_wp_error( $expired ) && 'puente_expired' === $expired->get_error_code(), 'fuera de la ventana de 300 s' );

		$unknown = Puente_Crypto::verify( $make( Puente_Crypto::headers( wp_generate_uuid4(), $secret, 'GET', $route, '' ) ), array( 'Puente_Peers', 'secret' ) );
		puente_assert( is_wp_error( $unknown ) && 'puente_unknown_site' === $unknown->get_error_code(), 'sitio desconocido' );
		Puente_Peers::delete( $peer );
	}
);

puente_test(
	'secreto cifrado con AES-256-GCM',
	static function () {
		$stored = Puente_Crypto::encrypt_secret( 'abc123' );
		puente_assert( 0 === strpos( $stored, 'gcm:' ) && false === strpos( $stored, 'abc123' ), 'no se guarda en claro' );
		puente_assert_same( 'abc123', Puente_Crypto::decrypt_secret( $stored ), 'se descifra' );
		puente_assert_same( '', Puente_Crypto::decrypt_secret( 'gcm:' . base64_encode( str_repeat( 'x', 40 ) ) ), 'un valor alterado no se descifra' ); // phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.obfuscation_base64_encode
	}
);

puente_test(
	'clave de enlace: válida, alterada y caducada',
	static function () {
		$key  = Puente_Peers::create_pairing_key();
		$data = Puente_Peers::parse_key( $key['key'] );
		puente_assert( is_wp_error( $data ) && 'puente_self' === $data->get_error_code(), 'no se enlaza consigo mismo' );
		puente_assert( null !== Puente_Peers::pending_secret(), 'hay clave pendiente' );
		puente_assert( is_wp_error( Puente_Peers::parse_key( 'puente1.basura' ) ), 'clave dañada rechazada' );
		$expired = 'puente1.' . puente_base64url_encode( wp_json_encode( array( 'v' => 1, 'site' => wp_generate_uuid4(), 'rest' => 'https://example.com/wp-json/puente/v1/', 'secret' => str_repeat( 'a', 64 ), 'exp' => time() - 1 ) ) );
		$result  = Puente_Peers::parse_key( $expired );
		puente_assert( is_wp_error( $result ) && 'puente_key_expired' === $result->get_error_code(), 'clave caducada rechazada' );
		Puente_Peers::consume_pending();
		puente_assert( null === Puente_Peers::pending_secret(), 'un solo uso' );
	}
);

puente_test(
	'límite de 5 intentos de enlace cada 10 minutos por IP',
	static function () {
		$_SERVER['REMOTE_ADDR'] = '203.0.113.' . wp_rand( 1, 250 );
		for ( $i = 0; $i < 5; $i++ ) {
			puente_assert( ! Puente_Peers::rate_limited(), 'intento ' . ( $i + 1 ) . ' permitido' );
		}
		puente_assert( Puente_Peers::rate_limited(), 'el sexto se bloquea' );
	}
);
