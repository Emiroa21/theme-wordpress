---
name: ai-agents
description: Úsala al modificar artifacts/api-server/src/ai (agentes, herramientas, ejecuciones) o wordpress/runtime/content.php.
---

# Agentes de IA

- Modelo y parámetros en `ai/client.ts` y `ai/runner.ts`. Mantén `thread: false`, `fallbacks: 'default'` y la comprobación de `refusal` / `max_tokens`.
- Una herramienta nueva: esquema Zod en `ai/tools.ts`, asígnala en `ai/agents.ts` y pruébala en `test/ai.test.ts` con `fakeAnthropic()`.
- Toda entrada del modelo es no fiable: valida rutas con `resolveThemeTarget`, escribe solo con `AgentFiles` (valida, registra para deshacer y usa la cola `writes`).
- Nunca amplíes `ALLOWED_PHP` con funciones que reciban variables o ejecuten lógica, ni permitas PHP fuera de `patterns/`.
- Contenido de WordPress solo con `content.php` (datos, `wp_kses_post`, capacidades). Ninguna herramienta ejecuta PHP recibido.
- Las pruebas no llaman a la API real; una prueba con la clave del usuario gasta tokens y requiere su permiso.
- Al terminar: `pnpm run typecheck`, `pnpm test`, `pnpm wp:check` y, si tocaste `content.php`, `pnpm test:content`.
