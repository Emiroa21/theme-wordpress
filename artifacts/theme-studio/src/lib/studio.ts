import { useQueryClient } from '@tanstack/react-query';
import {
  getGetAiStatusQueryKey,
  getGetStudioQueryKey,
  getListSitesQueryKey,
  useGetAiStatus,
  useGetStudio,
} from '@workspace/api-client-react';

/**
 * Estado general del estudio. Mientras WordPress arranca se refresca cada 2 s;
 * después, cada 15 s (actividad, almacenamiento, exportaciones en uso).
 */
export function useStudio() {
  return useGetStudio({
    query: {
      queryKey: getGetStudioQueryKey(),
      refetchInterval: (query) => (query.state.data?.runtime.state === 'starting' ? 2000 : 15000),
    },
  });
}

export function useInvalidateStudio() {
  const client = useQueryClient();
  return () => client.invalidateQueries({ queryKey: getGetStudioQueryKey() });
}

/** Tras crear, editar, borrar o activar un sitio. */
export function useInvalidateSites() {
  const client = useQueryClient();
  return async () => {
    await client.invalidateQueries({ queryKey: getListSitesQueryKey() });
    await client.invalidateQueries({ queryKey: getGetStudioQueryKey() });
  };
}

/** Estado de la IA; se refresca más a menudo mientras hay una ejecución. */
export function useAiStatus() {
  return useGetAiStatus({
    query: {
      queryKey: getGetAiStatusQueryKey(),
      refetchInterval: (query) => (query.state.data?.activeRunId ? 2000 : 15000),
    },
  });
}

/** Rutas que se abren por navegación (no por fetch): acceso rápido y descargas. */
export const loginUrl = (redirect: 'dashboard' | 'site-editor' = 'dashboard') =>
  `/api/studio/login${redirect === 'site-editor' ? '?redirect=site-editor' : ''}`;
export const downloadUrl = (id: string) => `/api/studio/download/${encodeURIComponent(id)}`;
export const SITE_PATH = '/api/wordpress';
