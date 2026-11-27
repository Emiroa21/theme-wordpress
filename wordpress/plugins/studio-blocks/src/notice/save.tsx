import { RichText, useBlockProps } from '@wordpress/block-editor';
import type { BlockSaveProps } from '@wordpress/blocks';

import type { NoticeAttributes } from './index';

export default function save( { attributes }: BlockSaveProps< NoticeAttributes > ) {
	const blockProps = useBlockProps.save( {
		className: `studio-notice studio-notice--${ attributes.tone }`,
		role: 'note',
	} );
	return (
		<div { ...blockProps }>
			<RichText.Content tagName="p" value={ attributes.content } />
		</div>
	);
}
