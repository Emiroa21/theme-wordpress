# Varios sitios

El estudio administra varios sitios de WordPress. **Solo uno está en marcha a la vez** (el activo): todas las pantallas, las rutas `/api/studio/*` y el proxy `/api/wordpress/*` actúan sobre él.

## Dónde vive cada cosa

| Ruta | Contenido | Git |
|---|---|---|
| `sites/<slug>/site.json` | Nombre, descripción, carpeta del tema y marca | Sí |
| `sites/<slug>/blueprint.json` | Preset de la próxima instalación limpia | Sí |
| `sites/<slug>/theme/` | Tema de bloques propio del sitio | Sí |
| `sites/<slug>/plugins/<plugin>/` | Plugins propios (opcional; se montan al arrancar el sitio) | Sí |
| `wordpress/themes/studio-theme` | **Plantilla** que se copia al crear un sitio | Sí |
| `wordpress/plugins/*` | Plugins compartidos por todos los sitios | Sí |
| `.local/sites/<slug>/` | WordPress, SQLite, medios, exportaciones, estado | No |
| `.local/studio/` | Sitio activo, `server.json`, bloqueo de la API | No |

El identificador (`slug`) cumple `^[a-z][a-z0-9-]{1,39}$`; los que empiezan por `twenty` están reservados.

## Operaciones (pantalla «Sitios»)

- **Crear:** copia la plantilla y cambia `studio-theme` por el identificador (text domain, slugs de patrones). No se activa solo.
- **Activar:** detiene el WordPress actual y arranca el elegido en segundo plano (mientras tanto, 503 con `Retry-After`). Espera a que terminen las escrituras y exportaciones en curso. La primera activación instala WordPress.
- **Editar:** nombre y descripción. La marca (style.css, theme.json) se cambia en «Marca y ajustes» del sitio activo.
- **Borrar datos:** elimina `.local/sites/<slug>`; el sitio sigue en la lista y se reinstala al activarlo. Con «Eliminar también el tema», borra además `sites/<slug>`. El sitio activo no se puede borrar.

Las cuotas, la retención, las exportaciones y la actividad son **por sitio**.

## CLI

```bash
pnpm wp:sites                       # lista; * = activo
pnpm wp:status --site=<slug>
pnpm wp:check --site=<slug>
pnpm wp:reset --confirm-delete-local-data --site=<slug>
```

`wp:sync` y `wp:export` actúan siempre sobre el sitio activo de la API en marcha.

## Migración desde la versión de un solo sitio

En el primer arranque sin carpeta `sites/` se crea `sites/principal` con el tema, la marca y el blueprint actuales (conserva la carpeta de tema `studio-theme`, que es la activa en la base), y `.local/wordpress-site` se traslada a `.local/sites/principal`. Detén cualquier proceso del estudio antes de actualizar.

A partir de ahí, el tema del sitio principal se edita en `sites/principal/theme`; los cambios en `wordpress/themes/studio-theme` solo afectan a los sitios nuevos.

## Concurrencia

Un único proceso de API por proyecto (`.local/studio/api.lock`) y un bloqueo por sitio (`runtime.lock`): nunca hay dos escritores sobre la misma base. Guardar un archivo abierto en otro sitio responde 409 `SITE_CHANGED`.
