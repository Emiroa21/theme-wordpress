/**
 * Puente Sync — pestaña Migración.
 *
 * Sin compilación: usa wp.apiFetch (cookie + nonce de WordPress) y wp.i18n.
 * Exporta e importa por pasos con barra de progreso; la subida del paquete es
 * troceada (8 MiB) y reanudable: el servidor responde cuántos bytes tiene ya.
 */
( function ( wp, config ) {
	'use strict';

	if ( ! wp || ! wp.apiFetch || ! config ) {
		return;
	}
	var __ = wp.i18n.__;
	var apiFetch = wp.apiFetch;
	var BASE = '/puente/v1/admin/migration';

	function progress( section, done, total, label ) {
		var box = section.querySelector( '.puente-progress' );
		box.hidden = false;
		box.querySelector( 'progress' ).value = Math.round( ( 100 * done ) / Math.max( 1, total ) );
		box.querySelector( '.puente-progress__label' ).textContent = label;
	}

	function show( section, text, isError ) {
		var result = section.querySelector( '.puente-result' );
		result.textContent = text;
		result.className = 'puente-result' + ( isError ? ' notice notice-error inline' : '' );
	}

	function errorText( error ) {
		return ( error && error.message ) || __( 'Error inesperado.', 'puente-sync' );
	}

	/** Repite los pasos de un trabajo hasta terminar. */
	function runSteps( section, path, job ) {
		var steps = {
			terms: __( 'Términos', 'puente-sync' ),
			content: __( 'Contenido', 'puente-sync' ),
			media: __( 'Medios', 'puente-sync' ),
			options: __( 'Opciones', 'puente-sync' ),
			theme: __( 'Tema', 'puente-sync' ),
			finalize: __( 'Empaquetando', 'puente-sync' ),
			backup: __( 'Respaldo', 'puente-sync' ),
			clear: __( 'Preparando reemplazo', 'puente-sync' ),
			report: __( 'Informe', 'puente-sync' ),
		};
		progress( section, job.done, job.total, steps[ job.step ] || job.step );
		if ( job.finished ) {
			return Promise.resolve( job );
		}
		return apiFetch( { path: BASE + path + '/' + job.id + '/step', method: 'POST' } ).then( function ( next ) {
			return runSteps( section, path, next );
		} );
	}

	// --- Exportar ---------------------------------------------------------------
	var exportForm = document.querySelector( '[data-puente-export]' );
	if ( exportForm ) {
		exportForm.addEventListener( 'submit', function ( event ) {
			event.preventDefault();
			var section = document.getElementById( 'puente-export' );
			var data = {};
			[ 'everything', 'theme', 'database', 'media' ].forEach( function ( name ) {
				data[ name ] = exportForm.elements[ name ].checked;
			} );
			exportForm.querySelector( '[type=submit]' ).disabled = true;
			show( section, '' );
			apiFetch( { path: BASE + '/export', method: 'POST', data: data } )
				.then( function ( job ) {
					return runSteps( section, '/export', job );
				} )
				.then( function ( job ) {
					var link = document.createElement( 'a' );
					link.href = config.downloadBase + job.id + '?_wpnonce=' + encodeURIComponent( config.nonce );
					link.className = 'button button-primary';
					link.textContent = __( 'Descargar paquete', 'puente-sync' );
					show( section, '' );
					section.querySelector( '.puente-result' ).appendChild( link );
				} )
				.catch( function ( error ) {
					show( section, errorText( error ), true );
				} )
				.finally( function () {
					exportForm.querySelector( '[type=submit]' ).disabled = false;
				} );
		} );
	}

	// --- Importar ---------------------------------------------------------------
	var importForm = document.querySelector( '[data-puente-import]' );
	if ( importForm ) {
		importForm.addEventListener( 'change', function () {
			importForm.querySelector( '.puente-confirm' ).hidden = importForm.elements.mode.value !== 'replace';
		} );

		function toBase64( buffer ) {
			var bytes = new Uint8Array( buffer );
			var binary = '';
			for ( var i = 0; i < bytes.length; i += 0x8000 ) {
				binary += String.fromCharCode.apply( null, bytes.subarray( i, i + 0x8000 ) );
			}
			return window.btoa( binary );
		}

		function hex( buffer ) {
			return Array.prototype.map
				.call( new Uint8Array( buffer ), function ( b ) {
					return ( '0' + b.toString( 16 ) ).slice( -2 );
				} )
				.join( '' );
		}

		/** Sube el archivo en fragmentos; el servidor indica desde dónde seguir. */
		function upload( section, file, sha ) {
			function send( offset ) {
				progress( section, offset, file.size, __( 'Subiendo', 'puente-sync' ) );
				return file
					.slice( offset, offset + config.chunk )
					.arrayBuffer()
					.then( function ( chunk ) {
						return apiFetch( {
							path: BASE + '/upload',
							method: 'POST',
							data: { sha256: sha, size: file.size, offset: offset, data: toBase64( chunk ) },
						} );
					} )
					.then( function ( result ) {
						return result.complete ? result : send( result.received );
					} );
			}
			// Primer intento con desplazamiento 0: si ya hay una parte, el servidor devuelve dónde reanudar.
			return send( 0 );
		}

		importForm.addEventListener( 'submit', function ( event ) {
			event.preventDefault();
			var section = document.getElementById( 'puente-import' );
			var file = importForm.querySelector( '#puente-package' ).files[ 0 ];
			var mode = importForm.elements.mode.value;
			var confirm = importForm.querySelector( '#puente-confirm' ).value;
			if ( ! file ) {
				return;
			}
			if ( mode === 'replace' && confirm !== config.confirmWord ) {
				show( section, __( 'Escribe CONFIRMAR para reemplazar el contenido.', 'puente-sync' ), true );
				return;
			}
			importForm.querySelector( '[type=submit]' ).disabled = true;
			show( section, '' );
			progress( section, 0, 1, __( 'Calculando SHA-256', 'puente-sync' ) );
			file.arrayBuffer()
				.then( function ( buffer ) {
					return window.crypto.subtle.digest( 'SHA-256', buffer );
				} )
				.then( function ( digest ) {
					var sha = hex( digest );
					return upload( section, file, sha ).then( function () {
						return apiFetch( { path: BASE + '/import', method: 'POST', data: { sha256: sha, mode: mode, confirm: confirm } } );
					} );
				} )
				.then( function ( job ) {
					return runSteps( section, '/import', job );
				} )
				.then( function ( job ) {
					var report = job.report || {};
					var src = report.source || {};
					var dst = report.destination || {};
					var lines = [
						__( 'Importación terminada.', 'puente-sync' ),
						__( 'Entradas', 'puente-sync' ) + ': ' + ( dst.posts || 0 ) + ' / ' + ( src.posts || 0 ),
						__( 'Medios', 'puente-sync' ) + ': ' + ( dst.attachments || 0 ) + ' / ' + ( src.attachments || 0 ),
						__( 'Términos', 'puente-sync' ) + ': ' + ( dst.terms || 0 ) + ' / ' + ( src.terms || 0 ),
					].concat( report.errors || [] );
					show( section, lines.join( '\n' ), ( report.errors || [] ).length > 0 );
					section.querySelector( '.puente-result' ).style.whiteSpace = 'pre-line';
				} )
				.catch( function ( error ) {
					show( section, errorText( error ), true );
				} )
				.finally( function () {
					importForm.querySelector( '[type=submit]' ).disabled = false;
				} );
		} );
	}
} )( window.wp, window.puenteMigration );
