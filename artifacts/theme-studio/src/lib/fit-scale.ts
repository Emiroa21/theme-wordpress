import { useEffect, useState } from 'react';

/** Escala el lienzo para que el viewport elegido quepa en el ancho disponible. */
export function useFitScale(width: number) {
  // Referencia por estado: el lienzo aparece después de cargar los datos.
  const [element, ref] = useState<HTMLDivElement | null>(null);
  const [scale, setScale] = useState(1);
  useEffect(() => {
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      const available = (entry?.contentRect.width ?? width) - 32;
      // Mientras el lienzo no tiene ancho se conserva la escala anterior.
      if (available > 0) setScale(Math.min(1, available / width));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [element, width]);
  return { ref, scale };
}
