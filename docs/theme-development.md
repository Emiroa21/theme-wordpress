# Desarrollo del tema y de los bloques

## Studio Theme (`wordpress/themes/studio-theme`)

> Es la plantilla de los sitios nuevos. El tema de cada sitio se edita en `sites/<slug>/theme` (ver `multisite.md`).

Tema de bloques (FSE) para WordPress 6.6+ y PHP 7.4+, sin fuentes ni imágenes externas.

| Archivo | Función |
|---|---|
| `theme.json` | Paleta (`accent`, `accent-contrast`, `base`, `base-2`, `contrast`, `contrast-2`, `border`), tipografía fluida, espaciados `20`–`80`, radios y sombra en `custom`, estilos por elemento y bloque. |
| `style.css` | Cabecera del tema y solo lo que `theme.json` no expresa (estilo «Tarjeta», botón contorno, `details`). |
| `functions.php` | Carga del estilo, estilos del editor, categoría de patrones «Studio» y estilo de bloque `core/group` → «Tarjeta» (`is-style-studio-card`). |
| `templates/` | `index`, `single` (con comentarios), `page`, `page-no-title` (personalizada, para portadas hechas con patrones), `archive`, `search`, `404`. |
| `parts/` | `header` (título + navegación con menú móvil) y `footer`. |
| `patterns/` | Biblioteca (abajo) y patrones ocultos con los textos traducibles de las plantillas (`hidden-*`). |

### Biblioteca de patrones

| Slug | Contenido |
|---|---|
| `studio-theme/hero` | Hero a todo el ancho: antetítulo, H1, texto y dos botones (principal y contorno). |
| `studio-theme/services` | Título, introducción y 3 tarjetas de servicio (`#servicios`). |
| `studio-theme/testimonials` | 3 citas en tarjetas sobre fondo suave. |
| `studio-theme/pricing` | 3 planes; el central destacado con el color de acento. |
| `studio-theme/faq` | Preguntas desplegables con el bloque Detalles (sin JavaScript). |

Reglas para patrones nuevos:

- Solo presets de `theme.json` (`backgroundColor`, `textColor`, `fontSize`, `var:preset|spacing|*`); nada de colores o tamaños sueltos.
- Textos con `esc_html_e()` / `esc_html()` y dominio `studio-theme`; atributos generados en PHP con `wp_json_encode()` y `JSON_HEX_*`.
- No abras un bloque en las dos ramas de un `if/else`: calcula los atributos en PHP y emite una sola apertura (ver `pricing.php`). `wp:check` lo exige.
- El marcado debe coincidir con lo que guarda cada bloque. `wp:check` valida la gramática; la validez completa la comprueba el editor (ver «Verificación»).

### Portada con patrones

Para que el blueprint cree una portada sin título con los patrones:

```json
{ "slug": "inicio", "title": "Inicio", "template": "page-no-title",
  "patterns": ["studio-theme/hero", "studio-theme/services", "studio-theme/pricing", "studio-theme/faq"] }
```

## Studio Blocks (`wordpress/plugins/studio-blocks`)

- `blocks/latest-posts` — bloque dinámico **sin compilación**: `block.json` (apiVersion 3), `editor.js` con `wp.element.createElement` y `ServerSideRender`, `editor.asset.php` con las dependencias, `render.php` (`WP_Query`, 1–12 entradas, todo escapado, `wp_reset_postdata()`).
- `src/` — pipeline **opcional** con `@wordpress/scripts` (TypeScript + JSX + SCSS). Ejemplo: `src/notice` (`studio/notice`).
- El plugin registra `blocks/*` siempre y `build/*` solo si existe.

### Pipeline opcional

No forma parte del workspace de pnpm (no se instala con `pnpm install`). Dentro del plugin:

```bash
cd wordpress/plugins/studio-blocks
npm install
npm run build        # compila src/* → build/* (no se versiona)
npm run start        # recompila al guardar
npm run typecheck
```

Usa `npm` aquí: pnpm 11 bloquea los scripts de instalación de algunas dependencias de `@wordpress/scripts` (`core-js`, `@parcel/watcher`) y `pnpm run` intenta reinstalar.

### `.distignore`

El exportador del estudio respeta `.distignore` en tema, plugin y Puente Sync (convención de WordPress): una ruta por línea relativa a la carpeta (`src`, `package.json`, `*.map`…). El ZIP del plugin incluye `build/` pero no las fuentes ni la configuración de desarrollo.

## Verificación

1. `pnpm wp:check` — PHP, JSON, `theme.json`, `block.json`, gramática de bloques y JS.
2. Arranca el estudio, abre una página en el editor y ejecuta en la consola del navegador (wp-admin):

```js
const bad = (bs, o = []) => { for (const b of bs) { if (b.isValid === false) o.push(b.name); bad(b.innerBlocks || [], o); } return o; };
const nonce = await fetch('/api/wordpress/wp-admin/admin-ajax.php?action=rest-nonce').then((r) => r.text());
const pats = await fetch('/api/wordpress/wp-json/wp/v2/block-patterns/patterns', { headers: { 'X-WP-Nonce': nonce } }).then((r) => r.json());
pats.filter((p) => p.name.startsWith('studio-theme/')).map((p) => [p.name, bad(wp.blocks.parse(p.content))]);
```

Última verificación (WordPress 7.1.5): 0 bloques inválidos en 8 patrones, 7 plantillas y 2 partes.
