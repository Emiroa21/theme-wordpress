/**
 * Bloque studio/notice (pipeline opcional con @wordpress/scripts).
 * Se compila a build/notice con `npm run build` dentro del plugin.
 */
import { type BlockConfiguration, registerBlockType } from '@wordpress/blocks';

import metadata from './block.json';
import Edit from './edit';
import save from './save';
import './style.scss';

export type Tone = 'info' | 'success' | 'warning';

// `type` (no `interface`) para cumplir la restricción Record<string, unknown> de @wordpress/blocks.
export type NoticeAttributes = {
	content: string;
	tone: Tone;
};

// block.json es la fuente de verdad (nombre, atributos, soportes); aquí solo edit/save.
registerBlockType( metadata as BlockConfiguration< NoticeAttributes >, {
	edit: Edit,
	save,
} );
