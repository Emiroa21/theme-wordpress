import { Link } from 'wouter';

export function NotFoundPage() {
  return (
    <div className="py-16 text-center">
      <p className="text-sm font-medium text-accent">404</p>
      <h1 className="mt-2 text-xl font-semibold text-zinc-900">Esta sección no existe</h1>
      <Link href="/" className="mt-4 inline-block text-sm font-medium text-accent hover:underline">
        Volver al resumen
      </Link>
    </div>
  );
}
