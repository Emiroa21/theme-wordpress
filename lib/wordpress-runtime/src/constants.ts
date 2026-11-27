/** Versión de PHP del runtime (PHP.wasm). */
export const PHP_VERSION = '8.3';
/** Búfer máximo de una respuesta de WordPress (no hay streaming). */
export const MAX_RESPONSE_BYTES = 64 * 1024 * 1024;
/** Segundos sugeridos en `Retry-After` mientras el runtime arranca. */
export const RETRY_AFTER_SECONDS = 3;
/** Tamaño máximo de un archivo fuente leído, validado o editado desde el panel. */
export const MAX_SOURCE_FILE_BYTES = 1024 * 1024;
