# @workspace/api-spec

Fuente de verdad de la API del estudio. Flujo obligatorio:

1. Editar `openapi.yaml`.
2. `pnpm lint:spec` (Redocly).
3. `pnpm codegen` → regenera `lib/api-client-react/src/generated` y `lib/api-zod/src/generated`.
4. Implementar en `artifacts/api-server` y consumir desde `artifacts/theme-studio`.
