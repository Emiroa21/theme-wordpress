# Migrar la base del estudio a MySQL / MariaDB

El estudio usa SQLite. La exportación **SQL** genera un volcado compatible con
**MySQL 8.4** y **MariaDB 10.11** con los tipos e índices originales de WordPress
(la capa SQLite conserva el esquema MySQL y lo devuelve con `SHOW CREATE TABLE`).

> El volcado contiene usuarios, hashes de contraseñas y borradores. Es privado:
> no lo subas a repositorios ni lo compartas.

## 1. Generar el volcado

- Panel → Exportaciones → «SQL para MySQL/MariaDB», o
- `pnpm wp:export sql --out=studio.sql` (MySQL 8.4)
- `pnpm wp:export sql --sql-target=mariadb1011 --out=studio-mariadb.sql`

Con `mariadb1011` las collations `utf8mb4_0900_*` (inexistentes en MariaDB) se
convierten a `utf8mb4_unicode_520_ci`. Las tablas de WordPress ya usan esa
collation, así que en la práctica ambos volcados suelen ser iguales.

Formato: una sentencia por línea (los saltos de línea de los datos van escapados),
cabecera `-- WordPress Theme Studio SQL dump` y marca final `-- Fin del volcado`.

## 2. Importar en el servidor de destino

Requisitos: PHP CLI 7.4+ con `mysqli` y una base de datos **vacía**.

```bash
STUDIO_DB_PASSWORD='***' php import-studio-sql.php \
  --host=127.0.0.1 --port=3306 --user=wp --database=wordpress \
  --file=studio.sql --site-url=https://ejemplo.com
```

El importador:

- se niega a ejecutarse desde la web (solo `PHP_SAPI === 'cli'`);
- rechaza bases que ya tienen tablas y volcados incompletos (sin marca de fin);
- lee la contraseña de `STUDIO_DB_PASSWORD`, nunca de la línea de órdenes;
- si una sentencia falla, se detiene e indica la línea (borra la base y repite);
- con `--site-url` actualiza solo `siteurl` y `home`.

## 3. Después de importar

1. Copia `wp-content/uploads` (la copia del CMS los incluye en `htdocs/wp-content/uploads`).
2. Instala el ZIP del tema y del plugin exportados.
3. Reemplaza las URLs del estudio dentro del contenido (incluye datos serializados):
   `wp search-replace 'http://localhost:5173/api/wordpress' 'https://ejemplo.com' --all-tables`
   o usa Puente Sync, que hace el reemplazo seguro.
4. Cambia la contraseña del administrador (`wp user update 1 --user_pass=…`): la del
   estudio es aleatoria y nadie la conoce.

## Verificado

- Importación real en MariaDB 10.4 (PHP 8.1): 12 tablas, índices compuestos, collation
  `utf8mb4_unicode_520_ci`, rechazo de base no vacía y de volcado truncado.
- Pendiente: prueba nativa en MySQL 8.4 y MariaDB 10.11.
