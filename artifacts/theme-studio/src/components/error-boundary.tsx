import { AlertTriangle, RotateCcw } from 'lucide-react';
import { Component, type ErrorInfo, type ReactNode } from 'react';

import { Button } from './ui';

interface State {
  error: Error | null;
}

/**
 * Límite de errores: un fallo de renderizado en una pantalla nunca deja el panel
 * en blanco. `resetKey` (la ruta actual) lo reinicia al navegar.
 */
export class ErrorBoundary extends Component<{ children: ReactNode; resetKey?: string; fullPage?: boolean }, State> {
  override state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('Error en el panel del estudio', error, info.componentStack);
  }

  override componentDidUpdate(prev: { resetKey?: string }): void {
    if (this.state.error && prev.resetKey !== this.props.resetKey) this.setState({ error: null });
  }

  override render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div className={this.props.fullPage ? 'flex min-h-full items-center justify-center p-6' : 'p-2'}>
        <div className="max-w-lg rounded-xl border border-red-200 bg-white p-6 shadow-sm">
          <div className="flex items-center gap-2 text-red-700">
            <AlertTriangle className="size-5" aria-hidden />
            <h2 className="font-semibold">Esta pantalla ha fallado</h2>
          </div>
          <p className="mt-2 text-sm text-zinc-600">
            El resto del estudio sigue funcionando. Puedes reintentar o ir a otra sección.
          </p>
          <pre className="mt-3 max-h-40 overflow-auto rounded-lg bg-zinc-50 p-3 text-xs text-zinc-700">{error.message}</pre>
          <Button className="mt-4" icon={<RotateCcw className="size-4" />} onClick={() => this.setState({ error: null })}>
            Reintentar
          </Button>
        </div>
      </div>
    );
  }
}
