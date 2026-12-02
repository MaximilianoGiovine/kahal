'use client';

import clsx from 'clsx';
import { useEffect, useRef } from 'react';
import { slideUrl } from '@/lib/escenario/api';

/** Miniaturas de las diapositivas: muestra dónde va la presentación y permite saltar a cualquiera. */
export function SlideStrip({ mediaId, count, current, onSelect }: { mediaId: string; count: number; current: number; onSelect: (index: number) => void }) {
  const strip = useRef<HTMLDivElement>(null);

  // La miniatura actual siempre a la vista.
  useEffect(() => {
    const el = strip.current?.querySelector<HTMLElement>(`[data-slide="${current}"]`);
    el?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
  }, [current]);

  return (
    <div ref={strip} className="mt-3 flex gap-2 overflow-x-auto pb-1" aria-label="Diapositivas">
      {Array.from({ length: count }, (_, i) => (
        <button
          key={i}
          data-slide={i}
          onClick={() => onSelect(i)}
          title={`Diapositiva ${i + 1}`}
          className={clsx('relative w-24 shrink-0 overflow-hidden rounded-lg border-2 transition', i === current ? 'border-accent shadow-glow' : 'border-transparent opacity-70 hover:opacity-100')}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={slideUrl(mediaId, i)} alt="" loading="lazy" className="aspect-video w-full bg-black object-contain" />
          <span className="absolute right-1 bottom-1 rounded bg-black/70 px-1 text-[10px] font-medium text-white tabular-nums">{i + 1}</span>
        </button>
      ))}
    </div>
  );
}
