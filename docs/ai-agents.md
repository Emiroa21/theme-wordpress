# Agentes de IA

La API ejecuta cinco agentes de Claude (`claude-opus-5-5`, SDK de Anthropic, Tool Runner en streaming) que construyen el **sitio activo** desde el panel.

## En el panel

- **Estudio IA** (`/ai`): conversaciones del sitio, elección de agente, actividad en vivo, plan, tokens y coste orientativo, vista previa que se recarga sola y, por ejecución, la tarjeta «Cambios» (diferencias, abrir en el editor y deshacer).
- **Sitios → Crear con IA:** formulario (nombre, negocio, descripción, tono, color) que crea el sitio, lo activa y encarga la construcción al Director.
- **Marca y ajustes** indica si la clave está configurada.

El panel consulta el progreso cada segundo con los hooks generados.

## Configuración

Copia `.env.example` como `.env.local`, pon `ANTHROPIC_API_KEY` y reinicia la API. La clave solo la lee el proceso de la API: nunca se devuelve ni llega al navegador. Cada ejecución consume tokens de tu cuenta.

## Agentes

| Id | Nombre | Qué puede hacer | Esfuerzo |
|---|---|---|---|
| `director` | Director | Leer, publicar el plan y delegar (de uno en uno) | high |
| `designer` | Diseñador | `theme.json`, `style.css`, `styles/*.json` y la marca | medium |
| `builder` | Constructor | Archivos del tema y renderizado | high |
| `writer` | Redactor | Páginas, entradas, menú, portada e identidad | low |
| `reviewer` | Revisor | Solo lectura, validación y renderizado | medium |

## Límites de seguridad

- Escritura solo dentro de `sites/<sitio>/theme`; `studio-blocks` es de solo lectura porque es compartido.
- **El PHP generado no puede ejecutar lógica:** solo patrones `patterns/*.php` con su cabecera y `esc_html_e`, `esc_attr_e` o `esc_url( get_theme_file_uri() )`. `functions.php` no se puede tocar.
- Todo archivo pasa los mismos validadores que el editor; con errores no se escribe y el agente recibe el diagnóstico.
- El contenido va por `wordpress/runtime/content.php` (datos JSON, `wp_kses_post`).
- Una ejecución a la vez; mientras dura no se puede cambiar de sitio (409 `AI_BUSY`).
- Por ejecución: 60 acciones y 600 000 tokens (entrada, salida y escritura de caché). El presupuesto se comprueba entre respuestas, así que puede excederse por la última.
- Si el modelo declina, la API reintenta con otro modelo (`fallbacks: "default"`).
- El historial se envía completo en cada vuelta (`thread: false`): no se usan los hilos de mensajes alojados en Anthropic.

## API

| Ruta | Uso |
|---|---|
| `GET /api/studio/ai` | Configurada, modelo, agentes y ejecución activa |
| `GET·POST /api/studio/ai/threads`, `GET …/{threadId}` | Conversaciones del sitio |
| `POST …/threads/{threadId}/messages` `{text, agent?}` | Arranca una ejecución (202) |
| `GET /api/studio/ai/runs/{runId}?after=N` | Estado, eventos, plan, cambios y uso |
| `GET …/runs/{runId}/diff?path=` | Contenido anterior y actual de un archivo cambiado |
| `POST …/runs/{runId}/cancel` · `/undo` | Cancelar · deshacer archivos |

Datos en `.local/sites/<sitio>/studio/ai/`. Entre mensajes, los agentes recuerdan los textos de la conversación, no las herramientas usadas.

**Deshacer** restaura los archivos (incluida la marca) y conserva los modificados después. No revierte páginas, entradas ni menús.

## Pruebas

`pnpm test` usa el Tool Runner real con un `fetch` simulado (sin red ni tokens). `pnpm test:content` prueba `content.php` en un WordPress real.
