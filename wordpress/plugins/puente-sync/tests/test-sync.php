<?php
/**
 * Pruebas de journal, medios troceados y conflictos (sin red).
 *
 * @package PuenteSync
 */

require __DIR__ . '/bootstrap.php';

puente_test(
	'el journal registra el estado final y no duplica',
	static function () {
		$before = Puente_Journal::latest_seq();
		$id     = wp_insert_post(
			array(
				'post_title'   => 'Journal',
				'post_status'  => 'publish',
				'post_content' => 'Uno',
			)
		);
		update_post_meta( $id, 'color', 'azul' );
		Puente_Tracker::flush();
		$changes = Puente_Journal::since( $before );
		puente_assert_same( 1, count( $changes ), 'un solo cambio por objeto' );
		puente_assert_same( 'azul', $changes[0]['payload']['meta']['color'][0], 'con el estado final (metadato incluido)' );
		Puente_Tracker::mark_post( $id );
		Puente_Tracker::flush();
		puente_assert_same( 1, count( Puente_Journal::since( $before ) ), 'sin cambios no hay nueva entrada' );
		wp_delete_post( $id, true );
		$last = Puente_Journal::since( $before );
		puente_assert_same( 'delete', $last[0]['action'], 'el borrado se registra con su UUID' );
	}
);

puente_test(
	'medios: fragmentos reanudables y verificación SHA-256',
	static function () {
		$data = random_bytes( 3000 );
		$sha  = hash( 'sha256', $data );
		$r1   = Puente_Media::receive_chunk( $sha, 3000, 0, substr( $data, 0, 1000 ) );
		puente_assert_same( 1000, $r1['received'], 'primer fragmento' );
		$wrong = Puente_Media::receive_chunk( $sha, 3000, 0, substr( $data, 0, 1000 ) );
		puente_assert_same( 1000, $wrong['received'], 'un desplazamiento repetido devuelve dónde continuar' );
		Puente_Media::receive_chunk( $sha, 3000, 1000, substr( $data, 1000, 1000 ) );
		$done = Puente_Media::receive_chunk( $sha, 3000, 2000, substr( $data, 2000 ) );
		puente_assert( true === $done['complete'] && Puente_Media::is_staged( $sha ), 'archivo completo y verificado' );
		wp_delete_file( Puente_Media::staged_path( $sha ) );

		$bad_sha = hash( 'sha256', 'otra cosa' );
		$bad     = Puente_Media::receive_chunk( $bad_sha, 10, 0, '0123456789' );
		puente_assert( is_wp_error( $bad ) && 'puente_media_checksum' === $bad->get_error_code(), 'SHA-256 distinto: se descarta' );
		puente_assert( ! Puente_Media::is_staged( $bad_sha ), 'no queda nada a medias' );
	}
);

/**
 * Simula un elemento recibido del otro sitio a partir del objeto local.
 *
 * @param int   $id      Entrada.
 * @param array $changes Cambios sobre la carga útil.
 */
function puente_test_remote_item( $id, array $changes ) {
	$payload         = array_merge( Puente_Serializer::export_post( get_post( $id ) ), $changes );
	$payload['hash'] = puente_payload_hash( $payload );
	return array(
		'uuid'    => $payload['uuid'],
		'type'    => 'post',
		'action'  => 'upsert',
		'hash'    => $payload['hash'],
		'payload' => $payload,
	);
}

puente_test(
	'conflictos: se aplica si solo cambió en origen; conflicto si cambió en los dos',
	static function () {
		$id = wp_insert_post(
			array(
				'post_title'  => 'Base',
				'post_status' => 'publish',
			)
		);
		Puente_Identity::set_synced_hash( 'post', $id, Puente_Applier::current_hash( 'post', $id ) );

		$same = Puente_Applier::apply( puente_test_remote_item( $id, array() ) );
		puente_assert_same( 'unchanged', $same['status'], 'misma versión: sin cambios' );

		$remote = Puente_Applier::apply( puente_test_remote_item( $id, array( 'title' => 'Remoto 1' ) ) );
		puente_assert_same( 'applied', $remote['status'], 'solo cambió en origen: se aplica' );
		puente_assert_same( 'Remoto 1', get_post( $id )->post_title, 'título actualizado' );

		wp_update_post(
			array(
				'ID'         => $id,
				'post_title' => 'Local',
			)
		);
		$conflict = Puente_Applier::apply( puente_test_remote_item( $id, array( 'title' => 'Remoto 2' ) ) );
		puente_assert_same( 'conflict', $conflict['status'], 'cambió en los dos: conflicto' );
		puente_assert_same( 'Local', get_post( $id )->post_title, 'no se sobrescribe nada' );
		puente_assert_same( 'Local', $conflict['local']['title'], 'el conflicto incluye la versión local' );

		$forced = Puente_Applier::apply( puente_test_remote_item( $id, array( 'title' => 'Remoto 2' ) ), true );
		puente_assert_same( 'applied', $forced['status'], 'forzado: se aplica' );
		puente_assert_same( 'Remoto 2', get_post( $id )->post_title, '«Usar remoto»' );
	}
);

puente_test(
	'resolución «Usar remoto» y «Conservar local» desde la tabla de conflictos',
	static function () {
		$peer = wp_generate_uuid4();
		$id   = wp_insert_post(
			array(
				'post_title'  => 'Local',
				'post_status' => 'publish',
			)
		);
		$uuid  = Puente_Identity::post_uuid( $id );
		$local = Puente_Serializer::export_post( get_post( $id ) );
		$item  = puente_test_remote_item( $id, array( 'title' => 'Remoto' ) );

		Puente_Conflicts::record( $peer, $uuid, 'post', $local, $item['payload'] );
		$open = Puente_Conflicts::open();
		puente_assert_same( $uuid, $open[0]['uuid'], 'conflicto abierto' );
		puente_assert_same( true, Puente_Conflicts::resolve( $open[0]['id'], 'remote' ), 'resolución remota' );
		puente_assert_same( 'Remoto', get_post( $id )->post_title, 'se aplicó la versión remota' );

		Puente_Conflicts::record( $peer, $uuid, 'post', Puente_Serializer::export_post( get_post( $id ) ), puente_test_remote_item( $id, array( 'title' => 'Otro' ) )['payload'] );
		$open   = Puente_Conflicts::open();
		$before = Puente_Journal::latest_seq();
		puente_assert_same( true, Puente_Conflicts::resolve( $open[0]['id'], 'local' ), 'resolución local' );
		puente_assert( isset( Puente_Conflicts::forced()[ $uuid ] ), 'queda marcado para envío forzado' );
		puente_assert( Puente_Journal::latest_seq() > $before, 'y en el journal para el próximo envío' );
		puente_assert_same( 0, Puente_Conflicts::count_open(), 'sin conflictos abiertos' );
	}
);

puente_test(
	'aplicar crea contenido nuevo con términos y padre por UUID',
	static function () {
		$term    = wp_insert_term( 'Noticias ' . wp_rand(), 'category' );
		$tuuid   = Puente_Identity::term_uuid( $term['term_id'] );
		$payload = array(
			'v'              => 1,
			'type'           => 'post',
			'uuid'           => wp_generate_uuid4(),
			'post_type'      => 'post',
			'status'         => 'publish',
			'title'          => 'Desde el otro sitio',
			'content'        => '<!-- wp:paragraph --><p>Hola <a href="{{puente:home_url}}/contacto/">contacto</a></p><!-- /wp:paragraph -->',
			'excerpt'        => '',
			'slug'           => 'desde-el-otro-sitio',
			'date_gmt'       => '2026-11-20 10:00:00',
			'menu_order'     => 0,
			'comment_status' => 'closed',
			'ping_status'    => 'closed',
			'password'       => '',
			'parent'         => null,
			'featured'       => null,
			'terms'          => array( 'category' => array( $tuuid ) ),
			'meta'           => array( 'origen' => array( 'remoto' ) ),
		);
		$payload['hash'] = puente_payload_hash( $payload );
		$result          = Puente_Applier::apply(
			array(
				'uuid'    => $payload['uuid'],
				'type'    => 'post',
				'action'  => 'upsert',
				'hash'    => $payload['hash'],
				'payload' => $payload,
			)
		);
		puente_assert_same( 'applied', $result['status'], 'aplicado' );
		$id   = Puente_Identity::find_post( $payload['uuid'] );
		$post = get_post( $id );
		puente_assert( false !== strpos( $post->post_content, untrailingslashit( home_url() ) . '/contacto/' ), 'URL convertida al dominio de este sitio' );
		puente_assert_same( array( (int) $term['term_id'] ), wp_get_post_terms( $id, 'category', array( 'fields' => 'ids' ) ), 'categoría por UUID' );
		puente_assert_same( 'remoto', get_post_meta( $id, 'origen', true ), 'metadato' );

		$tampered          = $payload;
		$tampered['title'] = 'Alterado';
		$bad               = Puente_Applier::apply(
			array(
				'uuid'    => $payload['uuid'],
				'type'    => 'post',
				'action'  => 'upsert',
				'hash'    => $payload['hash'],
				'payload' => $tampered,
			)
		);
		puente_assert_same( 'error', $bad['status'], 'una carga útil alterada se rechaza' );
	}
);
