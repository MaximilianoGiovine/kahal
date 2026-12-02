/**
 * Fondos predefinidos de la proyección. El CSS de cada uno está en globals.css (`.proj-bg-{id}`).
 * `canvas`: se dibuja con animación (partículas, estrellas). `light`: fondo claro, cambia el color de la letra.
 */
export interface Background {
  id: string;
  name: string;
  canvas?: 'particles' | 'stars';
  light?: boolean;
}

export const BACKGROUNDS: Background[] = [
  { id: 'violeta', name: 'Violeta' },
  { id: 'medianoche', name: 'Medianoche' },
  { id: 'aurora', name: 'Aurora' },
  { id: 'oceano', name: 'Océano' },
  { id: 'bosque', name: 'Bosque' },
  { id: 'brasas', name: 'Brasas' },
  { id: 'rosa', name: 'Rosa' },
  { id: 'dorado', name: 'Dorado' },
  { id: 'grafito', name: 'Grafito' },
  { id: 'amanecer', name: 'Amanecer', light: true },
  { id: 'particulas', name: 'Partículas', canvas: 'particles' },
  { id: 'estrellas', name: 'Estrellas', canvas: 'stars' },
];

export const backgroundById = (id: string) => BACKGROUNDS.find((b) => b.id === id) ?? BACKGROUNDS[0];
