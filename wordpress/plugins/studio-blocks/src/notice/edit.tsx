import { BlockControls, RichText, useBlockProps } from '@wordpress/block-editor';
import type { BlockEditProps } from '@wordpress/blocks';
import { ToolbarDropdownMenu } from '@wordpress/components';
import { __ } from '@wordpress/i18n';

import type { NoticeAttributes, Tone } from './index';

const TONES: { value: Tone; label: string }[] = [
	{ value: 'info', label: __( 'Información', 'studio-blocks' ) },
	{ value: 'success', label: __( 'Éxito', 'studio-blocks' ) },
	{ value: 'warning', label: __( 'Advertencia', 'studio-blocks' ) },
];

export default function Edit( { attributes, setAttributes }: BlockEditProps< NoticeAttributes > ) {
	const blockProps = useBlockProps( {
		className: `studio-notice studio-notice--${ attributes.tone }`,
		role: 'note',
	} );

	return (
		<>
			<BlockControls group="block">
				<ToolbarDropdownMenu
					icon="info-outline"
					label={ __( 'Tono del aviso', 'studio-blocks' ) }
					controls={ TONES.map( ( tone ) => ( {
						title: tone.label,
						isActive: attributes.tone === tone.value,
						onClick: () => setAttributes( { tone: tone.value } ),
					} ) ) }
				/>
			</BlockControls>
			<div { ...blockProps }>
				<RichText
					tagName="p"
					value={ attributes.content }
					onChange={ ( content: string ) => setAttributes( { content } ) }
					placeholder={ __( 'Escribe el aviso…', 'studio-blocks' ) }
				/>
			</div>
		</>
	);
}
