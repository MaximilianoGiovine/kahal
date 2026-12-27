'use client';

import clsx from 'clsx';
import { ArrowLeft, Maximize2, Minimize2 } from 'lucide-react';
import Link from 'next/link';
import { use, useEffect, useMemo, useState } from 'react';
import { LiveView } from '@/components/escenario/live-view';
import { MusicianStage } from '@/components/escenario/musician-stage';
import { PrepareView } from '@/components/escenario/prepare-view';
import { Button, ErrorState, Loading, Tabs } from '@/components/ui';
import { toLiveItems, useBundle, useLiveControl } from '@/lib/escenario/hooks';
import { dayLabel } from '@/lib/format';
import { can } from '@/lib/permissions';
import { useSession } from '@/lib/session';

type Mode = 'live' | 'prepare' | 'stage';

export default function ServiceWorkspace({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { me } = useSession();
  // Músicos: solo su vista. Operadores: además, el control en vivo. Quien prepara: además, Preparar.
  return can.worshipOperate(me) ? <OperatorWorkspace id={id} manager={can.worshipManage(me)} /> : <MusicianStage serviceId={id} />;
}

function OperatorWorkspace({ id, manager }: { id: string; manager: boolean }) {
  const { data: bundle, isLoading, error, refetch } = useBundle(id);
  const [mode, setMode] = useState<Mode>('live');
  const [focus, setFocus] = useState(false);

  // Un servicio vacío se abre en Preparar.
  useEffect(() => {
    if (manager && bundle && !bundle.service.items.length) setMode('prepare');
  }, [bundle?.service.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!focus) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && e.shiftKey && setFocus(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [focus]);

  const items = useMemo(() => toLiveItems(bundle?.service.items ?? []), [bundle]);
  const live = useLiveControl(id, items, bundle?.rev ?? '', mode === 'live');

  if (isLoading) return <Loading />;
  if (error || !bundle) return <ErrorState error={error} onRetry={refetch} />;

  return (
    <div className={clsx(focus && 'fixed inset-0 z-50 overflow-y-auto bg-bg p-3 sm:p-5')}>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Link href="/app/escenario" className="rounded-xl border border-border bg-surface-2 p-2 text-muted hover:text-fg" aria-label="Volver a Escenario">
          <ArrowLeft className="size-4" />
        </Link>
        <div className="mr-auto min-w-0">
          <p className="text-xs text-subtle">Escenario{bundle.service.date ? ` · ${dayLabel(bundle.service.date, 'long')}` : ''}</p>
          <h1 className="font-display truncate text-xl font-bold tracking-tight sm:text-2xl">{bundle.service.name}</h1>
        </div>
        <Tabs<Mode>
          value={mode}
          onChange={setMode}
          items={[
            { value: 'live', label: 'En vivo' },
            ...(manager ? [{ value: 'prepare' as const, label: 'Preparar' }] : []),
            { value: 'stage', label: 'Músicos' },
          ]}
        />
        <Button variant="ghost" size="sm" onClick={() => setFocus((f) => !f)} title={focus ? 'Volver al menú de Kahal' : 'Usar toda la pantalla'}>
          {focus ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
          <span className="hidden sm:inline">{focus ? 'Salir' : 'Pantalla completa'}</span>
        </Button>
      </div>

      {mode === 'live' && (
        <div className="@container">
          <LiveView serviceId={id} bundle={bundle} items={items} live={live} manager={manager} focus={focus} />
        </div>
      )}
      {mode === 'prepare' && manager && <PrepareView serviceId={id} bundle={bundle} />}
      {mode === 'stage' && <MusicianStage serviceId={id} />}
    </div>
  );
}
