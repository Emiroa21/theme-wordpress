import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ApiRequestError } from '@workspace/api-client-react';
import { lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { Route, Switch } from 'wouter';

import { ErrorBoundary } from './components/error-boundary';
import { Shell } from './components/shell';
import { ToastProvider } from './components/toast';
import './index.css';
import { ExportsPage } from './pages/exports';
import { GuidePage } from './pages/guide';
import { NotFoundPage } from './pages/not-found';
import { OverviewPage } from './pages/overview';
import { PreviewPage } from './pages/preview';
import { SettingsPage } from './pages/settings';
import { SitesPage } from './pages/sites';
import { Spinner } from './components/ui';

import { AiPage } from './pages/ai';

// El editor (CodeMirror) es la parte más pesada: se descarga solo al abrir «Código fuente».
const FilesPage = lazy(() => import('./pages/files').then((m) => ({ default: m.FilesPage })));

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // No reintentar errores del cliente (4xx); sí los 503 del arranque y fallos de red.
      retry: (count, error) =>
        count < 3 &&
        !(error instanceof ApiRequestError && error.status >= 400 && error.status < 500),
      retryDelay: (attempt, error) =>
        error instanceof ApiRequestError && error.retryAfterSeconds
          ? error.retryAfterSeconds * 1000
          : Math.min(1000 * 2 ** attempt, 8000),
      refetchOnWindowFocus: false,
    },
  },
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary fullPage>
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <Shell>
            <Suspense fallback={<Spinner />}>
              <Switch>
                <Route path="/" component={OverviewPage} />
                <Route path="/ai" component={AiPage} />
                <Route path="/sites" component={SitesPage} />
                <Route path="/files" component={FilesPage} />
                <Route path="/preview" component={PreviewPage} />
                <Route path="/exports" component={ExportsPage} />
                <Route path="/settings" component={SettingsPage} />
                <Route path="/guide" component={GuidePage} />
                <Route component={NotFoundPage} />
              </Switch>
            </Suspense>
          </Shell>
        </ToastProvider>
      </QueryClientProvider>
    </ErrorBoundary>
  </StrictMode>,
);
