import { defineConfig } from 'orval';

const input = { target: './openapi.yaml' };

export default defineConfig({
  // Hooks TanStack Query para el panel (artifacts/theme-studio).
  react: {
    input,
    output: {
      target: '../api-client-react/src/generated/index.ts',
      schemas: '../api-client-react/src/generated/model',
      mode: 'tags-split',
      client: 'react-query',
      httpClient: 'fetch',
      clean: true,
      override: {
        mutator: {
          path: '../api-client-react/src/custom-fetch.ts',
          name: 'customFetch',
        },
        // customFetch lanza ApiRequestError en respuestas no 2xx: los hooks reciben el cuerpo tipado.
        fetch: {
          includeHttpResponseReturnType: false,
        },
        // GET → useQuery; PUT/POST/DELETE → useMutation (comportamiento por defecto de Orval).
        query: {
          signal: true,
        },
      },
    },
  },
  // Esquemas Zod para validar entradas/salidas en artifacts/api-server.
  zod: {
    input,
    output: {
      target: '../api-zod/src/generated/index.ts',
      mode: 'tags-split',
      client: 'zod',
      clean: true,
    },
  },
});
