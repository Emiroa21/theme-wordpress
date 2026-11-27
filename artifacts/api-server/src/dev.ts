// Entrada de `pnpm dev`: fija NODE_ENV=development de forma multiplataforma.
process.env.NODE_ENV ??= 'development';
// En `pnpm dev` el navegador entra por el panel de Vite, que reenvía /api a esta API.
process.env.STUDIO_PUBLIC_ORIGIN ??= 'http://localhost:5173';
await import('./index.js');

export {};
