import { getListSitesQueryKey, useActivateSite, useListSites } from '@workspace/api-client-react';

import { errorMessage } from '../lib/errors';
import { useInvalidateSites } from '../lib/studio';
import { useToast } from './toast';

/** Selector del sitio activo (todas las pantallas actúan sobre él). */
export function SiteSwitcher({ active }: { active: string | undefined }) {
  const toast = useToast();
  const invalidate = useInvalidateSites();
  const sites = useListSites({ query: { queryKey: getListSitesQueryKey() } });
  const activate = useActivateSite({
    mutation: {
      onSuccess: () => void invalidate(),
      onError: (error) => toast.error('No se pudo cambiar de sitio', errorMessage(error)),
    },
  });
  if (!sites.data || !active) return null;
  return (
    <label className="block px-5 pb-3">
      <span className="mb-1 block text-[11px] font-semibold tracking-wide text-zinc-500 uppercase">Sitio</span>
      <select
        value={active}
        disabled={activate.isPending}
        onChange={(e) => activate.mutate({ slug: e.target.value })}
        className="h-8 w-full rounded-lg border border-zinc-300 bg-white px-2 text-sm"
      >
        {sites.data.sites.map((site) => (
          <option key={site.slug} value={site.slug}>
            {site.name}
          </option>
        ))}
      </select>
    </label>
  );
}
