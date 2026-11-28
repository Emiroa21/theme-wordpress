import { useQueryClient } from '@tanstack/react-query';
import { getGetStudioQueryKey, getListSitesQueryKey } from '@workspace/api-client-react';
import { clsx } from 'clsx';
import { BookOpen, Code2, ExternalLink, Globe, LayoutDashboard, MonitorSmartphone, Package, Palette, Sparkles } from 'lucide-react';
import { type ReactNode, useEffect, useRef } from 'react';
import { Link, useLocation } from 'wouter';

import { loginUrl, useStudio } from '../lib/studio';
import { ErrorBoundary } from './error-boundary';
import { RuntimeIndicator } from './runtime-status';
import { SiteSwitcher } from './site-switcher';

const NAV = [
  { href: '/', label: 'Resumen', icon: LayoutDashboard },
  { href: '/sites', label: 'Sitios', icon: Globe },
  { href: '/ai', label: 'Estudio IA', icon: Sparkles },
  { href: '/files', label: 'Código fuente', icon: Code2 },
  { href: '/preview', label: 'Vista previa', icon: MonitorSmartphone },
  { href: '/exports', label: 'Exportaciones', icon: Package },
  { href: '/settings', label: 'Marca y ajustes', icon: Palette },
  { href: '/guide', label: 'Guía', icon: BookOpen },
] as const;

export function Shell({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  const { data } = useStudio();
  const accent = data?.settings.accentColor;
  const studioName = data?.settings.studioName ?? 'Theme Studio';

  // Al cambiar de sitio, lo cargado del anterior (archivos, blueprint, vista previa) deja de valer.
  const site = data?.activeSite.slug;
  const previousSite = useRef(site);
  const queryClient = useQueryClient();
  useEffect(() => {
    if (previousSite.current && site && previousSite.current !== site) {
      const shared = [getGetStudioQueryKey()[0], getListSitesQueryKey()[0]] as unknown[];
      void queryClient.resetQueries({ predicate: (query) => !shared.includes(query.queryKey[0]) });
    }
    previousSite.current = site;
  }, [site, queryClient]);

  useEffect(() => {
    if (accent) document.documentElement.style.setProperty('--studio-accent', accent);
  }, [accent]);
  useEffect(() => {
    document.title = studioName;
  }, [studioName]);

  const isActive = (href: string) => (href === '/' ? location === '/' : location.startsWith(href));

  return (
    <div className="flex h-full flex-col md:flex-row">
      <aside className="flex shrink-0 flex-col border-b border-zinc-200 bg-white md:w-60 md:border-r md:border-b-0">
        <div className="flex items-center gap-3 px-5 py-4">
          <div className="grid size-8 place-items-center rounded-lg bg-accent text-sm font-bold text-white" aria-hidden>
            {studioName.slice(0, 1).toUpperCase()}
          </div>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-zinc-900">{studioName}</p>
            <RuntimeIndicator status={data?.runtime} />
          </div>
        </div>
        <SiteSwitcher active={site} />
        <nav aria-label="Secciones" className="flex gap-1 overflow-x-auto px-3 pb-3 md:flex-col md:overflow-visible">
          {NAV.map(({ href, label, icon: Icon }) => (
            <Link
              key={href}
              href={href}
              aria-current={isActive(href) ? 'page' : undefined}
              className={clsx(
                'flex shrink-0 items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition',
                isActive(href) ? 'bg-accent/10 text-accent' : 'text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900',
              )}
            >
              <Icon className="size-4" aria-hidden />
              {label}
            </Link>
          ))}
        </nav>
        <div className="mt-auto hidden border-t border-zinc-100 p-4 md:block">
          <a
            href={loginUrl()}
            target="_blank"
            rel="noreferrer"
            className="flex items-center justify-between rounded-lg px-3 py-2 text-sm text-zinc-600 hover:bg-zinc-100"
          >
            Abrir WordPress
            <ExternalLink className="size-3.5" aria-hidden />
          </a>
          <p className="mt-3 px-3 text-[11px] leading-snug text-zinc-400">
            Entorno privado de desarrollo. Quien abre el estudio es administrador de WordPress.
          </p>
        </div>
      </aside>
      <main className="min-w-0 flex-1 overflow-y-auto">
        {/* El estudio de IA usa todo el ancho para sus columnas. */}
        <div className={clsx('mx-auto px-5 py-6 md:px-8 md:py-8', location.startsWith('/ai') ? 'max-w-none' : 'max-w-6xl')}>
          <ErrorBoundary resetKey={location}>
            {/* Remontar al cambiar de sitio descarta borradores y formularios del anterior. */}
            <div key={location === '/sites' ? 'sites' : site}>{children}</div>
          </ErrorBoundary>
        </div>
      </main>
    </div>
  );
}
