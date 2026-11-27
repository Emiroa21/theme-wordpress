---
name: openapi-orval-contract
description: Úsala al crear o modificar cualquier endpoint de artifacts/api-server o cualquier llamada de datos en artifacts/theme-studio. Obliga a pasar por lib/api-spec/openapi.yaml y Orval.
---

# Contrato OpenAPI → Orval

1. Edita primero `lib/api-spec/openapi.yaml`:
   - `operationId` en camelCase (genera `useXxx`), un `tag` (`studio` o `health`).
   - Esquemas reutilizables en `components/schemas`; errores con `$ref: '#/components/responses/...'` (`ApiError { code, message, details? }`).
   - Documenta 503 (`RuntimeStarting`, con `Retry-After`) en operaciones que dependen del runtime, 507 `EXPORT_SPACE_LIMIT`, 409 y 422 donde apliquen.
2. `pnpm lint:spec` y `pnpm codegen`. Nunca edites `lib/*/src/generated/` a mano.
3. Servidor: valida `params`, `query` y `body` con los esquemas de `@workspace/api-zod` antes de tocar disco o runtime.
4. Panel: usa solo hooks de `@workspace/api-client-react` (`useGetStudio`, `useCreateExport`, …). Prohibido `fetch`/`axios` manual. Excepciones: navegación a `/api/studio/login`, descargas `/api/studio/download/:id` (enlace `<a href>`) y el `<iframe>` de `/api/wordpress/`.
5. `pnpm run typecheck` debe pasar antes de terminar.
