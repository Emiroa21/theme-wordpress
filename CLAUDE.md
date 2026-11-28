# WordPress Theme Studio — reglas del proyecto

Estudio **privado** de desarrollo local: ejecuta un WordPress real (PHP 8.3 en WebAssembly + SQLite) dentro de Node.js, con un panel web en español para administrar **varios sitios** (uno activo a la vez), editar código, previsualizar y exportar ZIP/SQL listos para producción. El estudio es el taller; el producto es un tema de bloques y plugins de WordPress normales, sin dependencia del estudio.

## Mapa del monorepo

| Ruta | Paquete | Qué es |
|---|---|---|
| `lib/api-spec` | `@workspace/api-spec` | **Fuente de verdad** de la API: `openapi.yaml` + `orval.config.ts` |
| `lib/api-client-react` | `@workspace/api-client-react` | Hooks TanStack Query **generados** por Orval + `custom-fetch.ts` |
| `lib/api-zod` | `@workspace/api-zod` | Esquemas Zod **generados** por Orval (validación en el servidor) |
| `lib/wordpress-runtime` | `@workspace/wordpress-runtime` | PHP.wasm + WordPress + SQLite, cola serializada, `wp:check` |
| `artifacts/api-server` | `@workspace/api-server` | Express 5: `/api/studio/*`, proxy crudo `/api/wordpress/*`, `/api/healthz` |
| `artifacts/theme-studio` | `@workspace/theme-studio` | Panel React + Vite + Tailwind + wouter + TanStack Query + Radix |
| `sites/<slug>` | — | Fuentes de cada sitio: `site.json`, `blueprint.json`, `theme/`, `plugins/` |
| `wordpress/themes/studio-theme` | — | **Plantilla** de tema FSE para sitios nuevos (WP 6.6+, PHP 7.4+) |
| `wordpress/plugins/studio-blocks` | — | Bloque `studio/latest-posts` + puente de compatibilidad SQLite |
| `wordpress/plugins/puente-sync` | — | Migración y sincronización bidireccional por UUID |
| `wordpress/runtime` | — | `seed.php`, `sync-theme.php`, `export-sql.php`, `import-studio-sql.php` |
| `wordpress/studio.config.json` · `studio.blueprint.json` | — | Marca y preset por defecto de los sitios nuevos |
| `scripts/` | — | CLI `pnpm wp:*` |

No existe ni debe crearse `lib/db` (el proyecto no usa PostgreSQL ni otra BD externa).

## Comandos

```bash
pnpm install
pnpm codegen                  # openapi.yaml -> lib/api-client-react + lib/api-zod
pnpm lint:spec                # Redocly sobre openapi.yaml
pnpm run typecheck            # tsc -b en todo el workspace
pnpm dev                      # api-server + theme-studio
pnpm test
pnpm --filter @workspace/api-server test
pnpm --filter @workspace/wordpress-runtime wp:check   # PHP (token_get_all), JSON, theme.json, marcado de bloques y JS sin abrir la BD
pnpm --filter @workspace/wordpress-runtime test       # cola, bloqueo, blueprint y validadores
pnpm --filter @workspace/wordpress-runtime smoke      # arranque real de WordPress (sin la API en marcha)
pnpm wp:sites                 # lista de sitios (* = activo)
pnpm wp:status                # --site=<slug> en status, check y reset
pnpm wp:sync                  # overrides del Editor del sitio -> archivos del tema
pnpm wp:export theme|plugin|puente|backup|sql
pnpm wp:check
pnpm wp:reset --confirm-delete-local-data
pnpm test:content                # content.php (IA) en un WordPress real
pnpm test:puente                 # pruebas PHP de Puente Sync en un WordPress real
pnpm test:puente:e2e             # extremo a extremo con 3 sitios (puertos 8801-8803)
```

## Reglas duras (no negociables)

1. **Contrato primero.** Todo cambio de rutas empieza en `lib/api-spec/openapi.yaml` → `pnpm codegen` → servidor (valida con `@workspace/api-zod`) → panel (usa hooks de `@workspace/api-client-react`). Prohibido `fetch` manual sin tipar en el panel y editar a mano `src/generated/`. Lo generado se versiona.
2. **Nunca dos escrituras simultáneas en SQLite.** Una sola instancia PHP; toda petición HTTP y tarea interna (`seed.php`, `sync-theme.php`, `export-sql.php`, …) pasa por la cola serializada del runtime. Un único proceso de API por proyecto (`.local/studio/api.lock`) y un solo WordPress en marcha: el del sitio activo.
3. **Nunca** exponer un endpoint que ejecute PHP enviado por el cliente. `runPHP` es un ayudante interno que solo ejecuta scripts del repositorio.
4. **PHP**: escapar toda salida (`esc_html`, `esc_attr`, `esc_url`, `wp_kses_post`), comprobar `current_user_can('manage_options')` / `install_themes`, nonces en acciones de administración, prefijos propios. Sin dependencias de extensiones ausentes en PHP.wasm (`imagick`, `redis`, cachés de objetos, `mysqli` directo fuera del importador SQL).
5. **`/api/studio/*`** solo responde con `NODE_ENV=development` y tras validar `Origin`/`Referer` de mismo origen. Las rutas de archivo se resuelven con `realpath` y deben quedar dentro del tema o plugin (sin path traversal; máx. 1 MB por lectura).
6. **Escrituras atómicas**: ajustes (`style.css` + `theme.json` + `studio.config.json`) en una transacción por lotes; exportaciones como `.partial` (0600) en carpeta privada (0700) → `rename` al nombre final; si algo falla, se limpia solo lo incompleto.
7. **Cuotas de exportación**: 512 MiB por archivo, 2 GiB en total, 128 MiB libres reservados (editables 1 MB–1 TB, por archivo ≤ total). Al excederse: HTTP **507** `EXPORT_SPACE_LIMIT`. Un error de capacidad nunca dispara la limpieza por retención. Borrado con confirmación; **409** si la exportación se está descargando.
8. **Arranque del runtime no bloqueante**: `starting → ready | error`; mientras tanto `/api/wordpress/*` responde **503** con `Retry-After`. Contraseña de admin aleatoria de 384 bits, nunca devuelta ni registrada.
9. Interfaz del panel **100 % en español**.
10. **IA:** la clave solo en `.env.local`; los agentes escriben únicamente en el tema del sitio activo y el PHP generado se limita a patrones sin lógica.
11. Al terminar cualquier cambio: `pnpm run typecheck` y `pnpm wp:check`.

## Persistencia

- `.local/sites/<slug>/htdocs` — núcleo de WordPress, base SQLite, uploads (ignorado por Git).
- `.local/sites/<slug>/studio` — exportaciones, estado, actividad, límites y retención de ese sitio.
- `.local/studio` — sitio activo, `server.json` y `api.lock`.
- `.local/cache` — ZIP del núcleo de WordPress (SHA-1 verificado) y del plugin SQLite; `wp:reset` la conserva.
- `.local/sites/<slug>/runtime.lock` — PID del proceso dueño del sitio; un segundo proceso falla con `RuntimeLockedError`.
- Las copias del CMS y los SQL contienen usuarios y hashes: nunca subirlos al repositorio.

## Sitios (ver `docs/multisite.md`)

- Todo código que use rutas de un sitio parte de `resolveStudioPaths(root, slug)`; sin `slug` es el activo. Nunca construyas rutas de sitio a mano.
- En la API, las rutas obtienen el contexto con `sites.current()`; las escrituras lo piden **dentro** de la cola `writes` (un cambio de sitio encolado antes no las desvía).
- `ensureSites(root)` crea `principal` y migra la estructura antigua; llámalo antes de usar el runtime fuera de la API.

## Runtime (`lib/wordpress-runtime`)

- `new WordPressRuntime({ siteUrl })` + `start()` (no bloquea, nunca rechaza; estado `starting → ready | error`). Antes de `ready`, `request()`/`runScript()` lanzan `RuntimeNotReadyError` (con `retryAfterSeconds`) → la API responde 503 + `Retry-After`.
- Todo pasa por `SerialQueue`: `request()` (HTTP crudo), `runScript(nombre)` (solo `INTERNAL_SCRIPTS`, archivos de `wordpress/runtime`) y `exclusive()` (tareas internas del servidor; nunca expuesto por HTTP).
- VFS: `/wordpress` ← `.local/wordpress-site/htdocs`; el tema del sitio, sus plugins y los plugins compartidos de `wordpress/plugins` montados en vivo en `wp-content`; scripts internos en `/internal/studio/runtime`; mu-plugins de plataforma (`wordpress/runtime/mu-plugins`) en `/internal/shared/mu-plugins` (no se copian al sitio ni se exportan).
- Scripts internos: reciben `STUDIO_ARGS` (JSON) y responden con `studio_runtime_finish()`/`studio_runtime_fail()` de `wordpress/runtime/lib/bootstrap.php` (marcador `@@STUDIO_RESULT@@`, salida siempre 0, éxito en `ok`).
- El mu-plugin bloquea peticiones loopback (una sola instancia PHP: se bloquearían) y `wp_mail` falla explícitamente (sin SMTP).
- `PhpLinter` usa una instancia PHP.wasm aparte **sin WordPress ni SQLite** (solo `token_get_all`), por eso no pasa por la cola del sitio. Reutilízalo en la API para `validateFile`/`saveFile` con `validateSource()`.
- Prueba de humo real: `pnpm --filter @workspace/wordpress-runtime smoke` (no con la API en marcha).

## API (`artifacts/api-server`)

- Entrada `src/index.ts` (se niega a arrancar sin `NODE_ENV=development` o si otro proceso vivo posee el sitio); `pnpm --filter @workspace/api-server dev` usa `src/dev.ts`.
- Variables: `PORT` (8787), `HOST` (127.0.0.1), `STUDIO_PUBLIC_ORIGIN` (origen que ve el navegador; el panel de Vite en la Fase 4 — WordPress genera sus URLs con `${STUDIO_PUBLIC_ORIGIN}/api/wordpress`), `STUDIO_ALLOWED_ORIGINS` (extra, separados por comas), `STUDIO_PROJECT_ROOT` (pruebas).
- Orden en `src/app.ts`: `hostGuard` (anti DNS rebinding, toda la API) → `/api/healthz` → proxy `/api/wordpress` (**antes** de `express.json`) → `/api/studio` con `developmentOnly` + `sameOrigin` + JSON. Errores siempre como `ApiError` (`src/errors.ts`; `HttpError.extra` para `diagnostics`).
- Todas las escrituras del estudio van por la `SerialQueue` `writes` (sección exclusiva) y, si tocan PHP, además por la cola del runtime.
- Sincronizar: `sync-theme.php` solo **lee** y devuelve marcado portátil; Node escribe con `writeBatchAtomic` y después pide `mode: 'clear'` para borrar los overrides de la base (los archivos vuelven a ser la fuente de verdad).
- Exportaciones (`src/services/exports.ts`): parcial en `.local/sites/<slug>/studio/tmp` → rename a `…/studio/exports/<uuid>.<ext>`; `StorageGuard` mide cada bloque; la copia del CMS se toma dentro de `runtime.exclusive()`. Puente Sync da 409 hasta que exista `wordpress/plugins/puente-sync` (Fase 5).
- `.local/studio/server.json` indica a la CLI dónde escucha la API (`wp:sync`, `wp:export … [--sql-target=mariadb1011] [--out=archivo]`).
- SQL: ver `docs/SQL-MIGRATION.md` (importador nativo `wordpress/runtime/import-studio-sql.php`).
- Pruebas: `test/helpers.ts` monta la app con un `FakeRuntime` sobre una copia temporal de `wordpress/`; nunca toques las fuentes reales en pruebas.

## Panel (`artifacts/theme-studio`)

- `pnpm dev` arranca API (8787) + panel Vite (5173). Abre **http://localhost:5173**: Vite reenvía todo `/api` a la API conservando el Host, y `src/dev.ts` de la API fija `STUDIO_PUBLIC_ORIGIN=http://localhost:5173`, así que WordPress genera sus URLs con el origen del panel.
- Pantallas en `src/pages/`: Resumen (`/`), Sitios (`/sites`, incluye «Crear con IA»), Estudio IA (`/ai`, componentes en `components/ai/`), Código fuente (`/files`, CodeMirror cargado de forma diferida), Vista previa (`/preview`), Exportaciones (`/exports`), Marca y ajustes (`/settings`, incluye el blueprint) y Guía (`/guide`).
- Datos solo con hooks de `@workspace/api-client-react`. Orval genera `useQuery` para GET y `useMutation` para escrituras; los hooks devuelven el cuerpo tipado y los errores llegan como `ApiRequestError` (`src/lib/errors.ts`). Pasa `queryKey: getXxxQueryKey()` cuando des opciones de query.
- Navegaciones permitidas sin hook: `/api/studio/login`, `/api/studio/download/:id` y el `<iframe>` de `/api/wordpress/` (`src/lib/studio.ts`).
- `ErrorBoundary` global y por pantalla (se reinicia al navegar); avisos con `useToast()`; confirmaciones irreversibles con `ConfirmDialog`. El color de acento de la marca se aplica en vivo (`--studio-accent`).
- La validación del editor comprueba gramática de bloques, JSON, PHP y JS; no comprueba que el HTML guardado coincida con lo que generaría cada bloque (eso lo detecta el Editor del sitio).

## Agentes de IA (`artifacts/api-server/src/ai`)

- `AiManager` (una ejecución a la vez) → `runAgentLoop` (Tool Runner) → herramientas de `tools.ts`. Las pruebas usan `test/fake-anthropic.ts`, nunca la API real.

## Skills del proyecto (`.claude/skills/`)

- `openapi-orval-contract` — al tocar endpoints o llamadas de datos.
- `php-wasm-sqlite-guard` — al tocar `lib/wordpress-runtime` o `wordpress/runtime`.
- `ai-agents` — al tocar `artifacts/api-server/src/ai` o `content.php`.
- `wp-fse-block-theme` — al tocar `studio-theme` o `studio-blocks`.

## Fases

1. Monorepo + `CLAUDE.md` + contrato OpenAPI/Orval. ✅
2. Runtime `lib/wordpress-runtime` (PHP.wasm, SQLite, cola, `seed.php` + blueprints, `wp:check`). ✅
3. `artifacts/api-server` (rutas `/api/studio/*`, proxy, cuotas, exportaciones ZIP/SQL). ✅
4. `artifacts/theme-studio` (5 pantallas, editor con validación en vivo, vista previa multidispositivo). ✅
5. `studio-theme` (5 patrones + plantillas), `studio-blocks` (`studio/latest-posts` sin compilación y pipeline opcional `@wordpress/scripts` con `studio/notice`). ✅ Ver `docs/theme-development.md`.
6. `puente-sync`: sincronización por UUID (journal, HMAC, emparejamiento, medios troceados, conflictos, lote firmado) y migración selectiva por paquetes. ✅ Ver `docs/puente-sync.md`; pruebas `pnpm test:puente` y `pnpm test:puente:e2e`.
Descartado: puente de compatibilidad para plugins de migración de terceros (All-in-One WP Migration). La exportación SQL y la migración de Puente Sync cubren esa necesidad.

7. Multisitio: `sites/<slug>`, `SiteManager`, rutas `/api/studio/sites`, pantalla «Sitios». ✅ Ver `docs/multisite.md`.
8. Núcleo de agentes de IA (Director, Diseñador, Constructor, Redactor, Revisor) en `api-server`. ✅ Ver `docs/ai-agents.md`; sin probar con la API real de Anthropic.
9. Panel «Estudio IA» y «Crear sitio con IA». ✅ Probado con IA simulada; falta la prueba con la API real.

Trabajo en paralelo: cada tarea tiene archivos propietarios distintos y nunca comparte la base SQLite ni `.local/`.
