---
name: php-wasm-sqlite-guard
description: Úsala al editar lib/wordpress-runtime o wordpress/runtime (PHP.wasm, SQLite, seed, sync, export-sql). Impone la cola serializada y la compatibilidad con PHP en WebAssembly.
---

# Guardia PHP.wasm + SQLite

- Toda operación que toque PHP o SQLite (peticiones HTTP, `seed.php`, `sync-theme.php`, `export-sql.php`, copias) se encola en la cola serializada del runtime. Nunca llames a la instancia PHP fuera de ella ni crees una segunda instancia.
- Un único proceso de API por proyecto y un solo WordPress en marcha (el sitio activo, `.local/sites/<slug>`). No abras el archivo SQLite desde Node directamente mientras el runtime esté activo.
- Ningún endpoint ejecuta PHP enviado por el cliente; `runPHP` solo carga scripts del repositorio con argumentos validados.
- No uses extensiones ausentes en PHP.wasm: `imagick`, `redis`, `memcached`, `apcu`, `pcntl`; `mysqli` solo en `import-studio-sql.php` (PHP CLI nativo). Comprueba con `extension_loaded()` y degrada con error explícito.
- Respuestas con búfer de 64 MiB máx.; sin cron de WordPress, sin SMTP, red saliente no garantizada.
- Errores: se propagan con mensaje claro; nunca se finge éxito ni se escriben archivos a medias.
- Secretos (contraseña de admin de 384 bits, claves de Puente Sync) nunca se registran ni se devuelven.
- Al terminar: `pnpm --filter @workspace/wordpress-runtime wp:check` y `pnpm run typecheck`.
