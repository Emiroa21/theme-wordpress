# Puente Sync 1.1.0

Plugin propio de WordPress (`wordpress/plugins/puente-sync`, prefijo `puente_`, dominio `puente-sync`, WordPress 6.6+, PHP 7.4+, sin Composer) con dos funciones: **sincronización bidireccional** entre el estudio y un sitio real, y **migración selectiva por paquetes**. Pantalla: Herramientas → Puente Sync (pestañas Estado, Enlace, Sincronización, Conflictos, Migración, Ajustes y Guía).

## Sincronización

| Aspecto | Cómo funciona |
|---|---|
| Identidad | Cada entrada, término y medio lleva un UUID v4 (`_puente_uuid`). El mapeo entre sitios es por UUID, nunca por ID. |
| Registro | Tabla `{prefix}puente_journal` (uuid, tipo, acción upsert/trash/delete, hash, sitio de origen, secuencia, estado, intentos, carga útil). Los cambios se acumulan durante la petición y se registran al final con el estado definitivo. |
| Carga útil portable | Sin IDs ni URLs del sitio: relaciones como UUID (padre, términos, destacada, `"id"`/`"ref"`/`"mediaId"` y `wp-image-N` en bloques) y URLs como marcadores. El mismo contenido da el mismo hash SHA-256 en los dos sitios. |
| Qué viaja | Entradas, páginas, tipos públicos, términos, medios (fragmentos de 8 MiB con SHA-256, reanudables), imagen destacada, bloques reutilizables y menús de bloques. Opcional: plantillas, partes y estilos globales. |
| Qué no viaja | Usuarios, comentarios, opciones, plugins, temas, widgets. El contenido nuevo se asigna al primer administrador. |
| Transporte | El estudio inicia siempre: «Sincronizar ahora» = recoger y luego enviar. Envío automático al guardar (activable). Sin red: lote `.json` firmado. |
| Autenticación | HMAC-SHA256 sobre método, ruta + consulta ordenada, marca de tiempo, nonce y SHA-256 del cuerpo. Cabeceras `X-Puente-Site/Timestamp/Nonce/Signature`, ventana ±300 s, nonces de un solo uso, `hash_equals`. Secreto cifrado con AES-256-GCM si hay OpenSSL. |
| Emparejamiento | El sitio real genera una clave (URL REST + id + secreto) que caduca a los 15 min y es de un solo uso; el estudio la pega y confirma con una petición firmada. Límite de 5 intentos cada 10 min por IP (`REMOTE_ADDR`). Un intento fallido no rompe un enlace existente. |
| Conflictos | Si el objeto cambió aquí desde la última sincronización (su hash ya no es el sincronizado) y llega otra versión, no se toca nada: se abre un conflicto con la diferencia lado a lado. «Conservar local» reenvía la versión local forzada; «Usar remoto» aplica la remota. |
| Antibucle | Lo que se aplica desde el otro sitio no se registra en el journal; tras aplicar o enviar se guarda el hash sincronizado. |

## Migración por paquetes

- **Exportar** (por pasos, con barra de progreso): «Migrarlo todo», «Tema activo» (archivos + tema padre), «Base de datos» (contenido, términos, menús de bloques y opciones básicas) y «Archivos de medios» (solo con la base de datos).
- Paquete: `manifest.json` (versiones, URL de origen, conteos y SHA-256 + tamaño de cada archivo), `terms.json`, `content-NNNN.json` (500 elementos por lote), `options.json`, `media/<sha256>.part-NNNN` (8 MiB) y `theme/<slug>/…`. ZIP con ZipArchive.
- **Importar**: subida troceada y reanudable (el servidor indica desde qué byte seguir), verificación de tamaño y SHA-256 de cada archivo del manifest, rechazo de rutas con `..`, URLs convertidas al destino (también en datos serializados y bloques), segunda pasada para referencias, informe final origen/destino.
- Modos: **Fusionar** (por UUID; la versión del paquete gana) y **Reemplazar** (exige escribir `CONFIRMAR`, crea antes un paquete de respaldo de la base de datos y borra las entradas que no vienen en el paquete; los medios se conservan).
- Temas: se copian a `wp-content/themes` con respaldo de lo sobrescrito, exigen `install_themes` y no se activan solos. Dentro del estudio (`STUDIO_RUNTIME`) no se copian: allí los temas se editan en `sites/<slug>/theme`.

## API REST (`puente/v1`)

- Entre sitios (firmadas): `POST pair/confirm`, `GET ping`, `GET changes?since&limit`, `POST apply`, `GET|POST media`.
- Administración (cookie + nonce, `manage_options`): `admin/status`, `admin/pairing-key`, `admin/pair`, `admin/peers/{id}`, `admin/sync`, `admin/conflicts`, `admin/conflicts/{id}/resolve`, `admin/batch/export|import`, `admin/settings`, `admin/migration/export|…/step|download/{job}|upload|import|…/step`.

## Pruebas

```bash
pnpm test:puente       # 12 pruebas PHP dentro de un WordPress real (hash, URLs, firma, nonces, clave, límite, medios, conflictos)
pnpm test:puente:e2e   # 3 sitios reales: enlace, envío automático, medios de 12 MiB, conflictos, borrado, lote firmado, defensas, pantallas, migración
```

## Limitaciones conocidas

- Probado SQLite → SQLite (sitios del estudio). La importación hacia MySQL real no se ha probado de extremo a extremo.
- Solo se sincronizan menús de bloques (`wp_navigation`), no los menús clásicos.
- El límite de intentos de enlace usa `REMOTE_ADDR` (detrás de un proxy, todas las peticiones pueden compartir IP).
- El cálculo de SHA-256 del paquete en el navegador carga el archivo completo en memoria (adecuado para paquetes de cientos de MB).
- Sin pruebas en PHP 7.4 real: el código evita sintaxis posterior a 7.4 y se comprobó con PHP 8.1 y 8.3.
