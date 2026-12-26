'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { api } from '@/lib/api';
import { qk, type Bundle, type SongSummary } from '@/lib/escenario/api';
import type { LiveEvent, LiveItem } from '@/lib/escenario/live';
import { SongSearch } from './song-search';

/**
 * Buscador de En vivo: encuentra cualquier canción de la biblioteca de la iglesia por título, autor o letra.
 * Si ya está en el servicio, salta a ella; si no, la agrega después de lo que está en pantalla.
 */
export function SongFinder({
  serviceId,
  bundle,
  items,
  currentIndex,
  dispatch,
  manager,
  className,
}: {
  serviceId: string;
  bundle: Bundle;
  items: LiveItem[];
  currentIndex: number;
  dispatch: (e: LiveEvent) => void;
  manager: boolean;
  className?: string;
}) {
  const qc = useQueryClient();
  /** Elemento recién agregado que se muestra en cuanto aparece en la lista del control. */
  const [pending, setPending] = useState<string | null>(null);

  useEffect(() => {
    if (!pending) return;
    const index = items.findIndex((i) => i.id === pending);
    if (index < 0) return;
    setPending(null);
    dispatch({ type: 'GOTO_ITEM', index });
  }, [pending, items, dispatch]);

  /** Posición en el servicio; si se repite, la siguiente a lo que está en pantalla. -1 si no está. */
  const indexOf = (songId: string) => {
    const found = bundle.service.items.flatMap((it, i) => (it.kind === 'song' && it.song.id === songId ? [i] : []));
    return found.find((i) => i >= currentIndex) ?? found[0] ?? -1;
  };

  const add = async (song: SongSummary) => {
    const res = await api<{ itemId: string; bundle: Bundle }>(`/worship/services/${serviceId}/songs`, {
      method: 'POST',
      body: { songId: song.id, afterItemId: bundle.service.items[currentIndex]?.id },
    });
    // Una recarga en curso traería la lista sin la canción.
    await qc.cancelQueries({ queryKey: qk.bundle(serviceId) });
    qc.setQueryData<Bundle>(qk.bundle(serviceId), res.bundle);
    void qc.invalidateQueries({ queryKey: qk.services });
    return res.itemId;
  };

  return (
    <SongSearch
      className={className}
      pickTitle="Mostrar ahora"
      hint={manager ? 'Enter la muestra ahora.' : 'Enter muestra las que están en el servicio. Para agregar otras hace falta el permiso Preparar Escenario.'}
      canPick={(song) => manager || indexOf(song.id) >= 0}
      tagOf={(song) => (indexOf(song.id) >= 0 ? 'En el servicio' : null)}
      onPick={async (song) => {
        const index = indexOf(song.id);
        if (index >= 0) dispatch({ type: 'GOTO_ITEM', index });
        else setPending(await add(song));
      }}
      secondary={
        manager
          ? {
              label: 'A continuación',
              title: 'Agregar después de lo que está en pantalla, sin mostrarla todavía',
              onClick: async (song) => {
                await add(song);
                toast.success(`Agregada al servicio: ${song.title}`);
              },
            }
          : undefined
      }
    />
  );
}
