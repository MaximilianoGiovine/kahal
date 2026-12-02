import type { Metadata } from 'next';
import { StageShell } from '@/components/escenario/stage-shell';

export const metadata: Metadata = { title: 'Escenario' };

/** Pantallas de Escenario sin el menú de la app: la proyección y la vista de los músicos ocupan toda la pantalla. */
export default function EscenarioLayout({ children }: { children: React.ReactNode }) {
  return <StageShell>{children}</StageShell>;
}
