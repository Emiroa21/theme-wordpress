import type { ReactNode } from 'react';

import { Card, PageHeader } from '../components/ui';

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card title={title}>
      <div className="space-y-3 text-sm leading-relaxed text-zinc-700 [&_code]:rounded [&_code]:bg-zinc-100 [&_code]:px-1 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-[12px] [&_li]:ml-4 [&_ol]:list-decimal [&_ul]:list-disc">
        {children}
      </div>
    </Card>
  );
}

export function GuidePage() {
  return (
    <>
      <PageHeader
        title="Guía"
        description="Cómo funciona el taller, cómo pedir cambios al agente y qué entregar a cada cliente."
      />
      <div className="grid gap-6 lg:grid-cols-2">
        <Section title="Cómo funciona el taller">
          <p>
            El estudio ejecuta un <strong>WordPress real</strong> (PHP 8.3 en WebAssembly con SQLite) dentro del proyecto. El
            tema del sitio activo (<code>sites/&lt;sitio&gt;/theme</code>) y el plugin compartido <code>studio-blocks</code> se montan en vivo: editar un archivo se ve al
            instante en WordPress.
          </p>
          <p>
            El estudio es el taller; el producto es un tema y un plugin de WordPress normales, sin ninguna dependencia del
            estudio una vez exportados.
          </p>
        </Section>

        <Section title="Trabajar con los agentes">
          <ul className="space-y-1">
            <li><strong>Director</strong> (automático) planifica y reparte; usa un agente concreto para un retoque.</li>
            <li><strong>Diseñador</strong>, <strong>Constructor</strong> y <strong>Redactor</strong> cambian estilos, plantillas y contenido; el <strong>Revisor</strong> solo comprueba.</li>
            <li>Di qué negocio es, para quién, el tono y las páginas que necesitas.</li>
            <li>Revisa la tarjeta «Cambios» y usa «Deshacer ejecución» si no te convence (no revierte páginas ni menús).</li>
            <li>No inventan datos verificables: sustituye los marcadores entre corchetes.</li>
          </ul>
        </Section>

        <Section title="Flujo recomendado">
          <ol className="space-y-1">
            <li>Pide cambios concretos al tema o al plugin (o edítalos en «Código fuente»).</li>
            <li>Abre WordPress y crea contenido: páginas, entradas, menús y medios.</li>
            <li>Ajusta plantillas y estilos en el Editor del sitio.</li>
            <li>Pulsa <strong>Sincronizar tema</strong> para llevar esos cambios a los archivos.</li>
            <li>Exporta el ZIP del tema (y del plugin) y pruébalo en un WordPress real.</li>
          </ol>
        </Section>

        <Section title="Cómo escribir buenos prompts">
          <ul className="space-y-1">
            <li>Una tarea por petición y con archivos concretos: «crea un patrón hero en <code>patterns/hero.php</code> con título, texto y botón».</li>
            <li>Pide usar los colores y espaciados de <code>theme.json</code> (variables <code>--wp--preset--*</code>), no valores sueltos.</li>
            <li>La lógica que no depende del diseño (bloques, shortcodes, tipos de contenido) va en el plugin, no en <code>functions.php</code>.</li>
            <li>Termina siempre con <code>pnpm wp:check</code> y <code>pnpm run typecheck</code>.</li>
          </ul>
        </Section>

        <Section title="Separar tareas sin pisarse">
          <p>
            Tema, plugin y panel evolucionan por separado: cada tarea o agente debe tener archivos propietarios distintos y
            nunca compartir la base SQLite ni la carpeta <code>.local/</code>. Solo puede haber un proceso de API por proyecto.
          </p>
        </Section>

        <Section title="ZIP del tema frente a copia del CMS">
          <ul className="space-y-1">
            <li><strong>ZIP del tema / plugin:</strong> lo que se entrega e instala en el hosting del cliente. Sin páginas ni imágenes.</li>
            <li><strong>Copia del CMS:</strong> respaldo privado del entorno (núcleo, SQLite, medios, usuarios). Para restaurar el estudio, no para migrar.</li>
            <li><strong>SQL:</strong> la base para MySQL 8.4 / MariaDB 10.11, cargable con <code>import-studio-sql.php</code> en una base vacía.</li>
            <li><strong>Puente Sync:</strong> para llevar o sincronizar contenido con un sitio real.</li>
          </ul>
        </Section>

        <Section title="Seguridad y privacidad">
          <ul className="space-y-1">
            <li>El estudio solo funciona en modo desarrollo y debe mantenerse <strong>privado</strong>: quien lo abre es administrador de WordPress.</li>
            <li>Las copias del CMS y los SQL contienen usuarios y hashes de contraseñas: no los compartas ni los subas a repositorios.</li>
            <li>Antes de compartir un proyecto que tuvo contenido real: exporta un respaldo privado, detén la API y ejecuta <code>pnpm wp:reset --confirm-delete-local-data</code>.</li>
          </ul>
        </Section>

        <Section title="Limitaciones conocidas">
          <ul className="space-y-1">
            <li>PHP sin todas las extensiones nativas (p. ej. imagick, redis): los plugins que las exijan pueden fallar.</li>
            <li>SQLite traduce las consultas de MySQL: algunos plugins con SQL muy específico pueden comportarse distinto.</li>
            <li>Sin cron real, sin SMTP y sin garantía de red saliente. El sitio no puede hacerse peticiones a sí mismo.</li>
            <li>Respuestas de hasta 64 MiB; el rendimiento no refleja el de producción.</li>
            <li>Prueba siempre el ZIP final en un WordPress real antes de entregarlo.</li>
          </ul>
        </Section>

        <Section title="Línea de comandos">
          <ul className="space-y-1 font-mono text-xs">
            <li><code>pnpm wp:status</code> — estado del runtime</li>
            <li><code>pnpm wp:sync</code> — sincronizar el Editor con los archivos</li>
            <li><code>pnpm wp:export theme|plugin|puente|backup|sql</code></li>
            <li><code>pnpm wp:check</code> — validar PHP, JSON, bloques y JS</li>
            <li><code>pnpm wp:reset --confirm-delete-local-data</code></li>
          </ul>
        </Section>
      </div>
    </>
  );
}
