# WordPress Theme Studio

Estudio privado de desarrollo local para temas de bloques y plugins de WordPress. Ejecuta un WordPress real (PHP 8.3 en WebAssembly + SQLite) dentro de Node.js y exporta paquetes ZIP/SQL listos para producción.

> Solo para desarrollo local. Quien abre el estudio es administrador de WordPress: no lo publiques.

```bash
pnpm install
pnpm dev          # API (8787) + panel (5173)
```

Abre **http://localhost:5173**. La primera vez descarga WordPress (necesita red) e instala un sitio limpio.

En **Sitios** se crean y activan varios sitios; cada uno guarda sus fuentes en `sites/<slug>` (ver [docs/multisite.md](docs/multisite.md)).

Agentes de IA: copia `.env.example` como `.env.local` con tu `ANTHROPIC_API_KEY` y usa **Estudio IA** o **Sitios → Crear con IA** (ver [docs/ai-agents.md](docs/ai-agents.md)).

```bash
pnpm run typecheck
pnpm test
pnpm wp:check
```

Reglas de arquitectura y comandos: ver [CLAUDE.md](CLAUDE.md).
