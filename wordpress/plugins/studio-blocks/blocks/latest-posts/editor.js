/**
 * Editor del bloque studio/latest-posts.
 *
 * Sin JSX ni compilación: usa los globales wp.* que WordPress ya carga
 * (dependencias declaradas en editor.asset.php). La vista previa en el editor
 * la genera el servidor con render.php (ServerSideRender), así el editor y el
 * sitio muestran exactamente lo mismo.
 */
( function ( wp ) {
	'use strict';

	var el = wp.element.createElement;
	var __ = wp.i18n.__;
	var InspectorControls = wp.blockEditor.InspectorControls;
	var useBlockProps = wp.blockEditor.useBlockProps;
	var PanelBody = wp.components.PanelBody;
	var RangeControl = wp.components.RangeControl;
	var ToggleControl = wp.components.ToggleControl;
	var ServerSideRender = wp.serverSideRender;

	wp.blocks.registerBlockType( 'studio/latest-posts', {
		edit: function ( props ) {
			var attributes = props.attributes;
			var setAttributes = props.setAttributes;

			return el(
				'div',
				useBlockProps(),
				el(
					InspectorControls,
					null,
					el(
						PanelBody,
						{ title: __( 'Ajustes', 'studio-blocks' ) },
						el( RangeControl, {
							label: __( 'Número de entradas', 'studio-blocks' ),
							value: attributes.postsToShow,
							min: 1,
							max: 12,
							onChange: function ( value ) {
								setAttributes( { postsToShow: Math.min( 12, Math.max( 1, value || 1 ) ) } );
							},
							__nextHasNoMarginBottom: true,
						} ),
						el( ToggleControl, {
							label: __( 'Mostrar fecha', 'studio-blocks' ),
							checked: attributes.showDate,
							onChange: function ( value ) {
								setAttributes( { showDate: value } );
							},
							__nextHasNoMarginBottom: true,
						} ),
						el( ToggleControl, {
							label: __( 'Mostrar extracto', 'studio-blocks' ),
							checked: attributes.showExcerpt,
							onChange: function ( value ) {
								setAttributes( { showExcerpt: value } );
							},
							__nextHasNoMarginBottom: true,
						} )
					)
				),
				el( ServerSideRender, {
					block: 'studio/latest-posts',
					attributes: attributes,
					skipBlockSupportAttributes: true,
				} )
			);
		},
		// Bloque dinámico: el HTML lo genera render.php en cada petición.
		save: function () {
			return null;
		},
	} );
} )( window.wp );
