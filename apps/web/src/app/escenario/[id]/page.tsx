'use client';

import { use } from 'react';
import { MusicianStage } from '@/components/escenario/musician-stage';

/** Vista de los músicos sin el menú de la app (por ejemplo, una tablet fija en el escenario). */
export default function StagePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return (
    <div className="min-h-dvh px-3 pt-3 sm:px-6">
      <MusicianStage serviceId={id} standalone />
    </div>
  );
}
