'use client';

import clsx from 'clsx';
import { useEffect, useRef } from 'react';
import { projectedLines, type Section } from '@/lib/escenario/song';

/**
 * Partes de la canción como cuadros con la letra que verá la congregación y su nombre debajo (Verso 1, Coro, Puente).
 * Permite leer una parte antes de proyectarla y saltar a cualquiera.
 */
export function SectionCards({ sections, current, onSelect }: { sections: Section[]; current: number; onSelect: (index: number) => void }) {
  const area = useRef<HTMLDivElement>(null);

  // La parte actual siempre a la vista. Se desplaza solo este recuadro: los botones del control no se mueven.
  useEffect(() => {
    const box = area.current;
    const card = box?.querySelector<HTMLElement>(`[data-section="${current}"]`);
    if (!box || !card) return;
    const outer = box.getBoundingClientRect();
    const inner = card.getBoundingClientRect();
    if (inner.top < outer.top || inner.bottom > outer.bottom) box.scrollTo({ top: box.scrollTop + inner.top - outer.top - 4, behavior: 'smooth' });
  }, [current, sections]);

  return (
    <div ref={area} role="group" aria-label="Partes de la canción" className="mt-3 grid max-h-[max(15rem,34dvh)] grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] @3xl:grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] gap-2 overflow-y-auto p-1">
      {sections.map((s) => {
        // La intro y las partes de solo acordes no proyectan letra: la congregación ve el logo.
        const lines = s.type === 'intro' ? [] : projectedLines(s);
        const selected = s.i === current;
        return (
          <button
            key={s.i}
            type="button"
            data-section={s.i}
            onClick={() => onSelect(s.i)}
            aria-current={selected || undefined}
            className={clsx(
              'flex flex-col overflow-hidden rounded-xl border-2 text-center transition',
              selected ? 'border-accent shadow-glow' : 'border-border hover:border-accent/50',
            )}
          >
            <span className="flex min-h-20 w-full flex-1 flex-col items-center justify-center bg-black px-2 py-2.5 text-xs leading-snug font-medium break-words text-white">
              {lines.length ? (
                lines.map((line, i) => (
                  <span key={i} className="block max-w-full">
                    {line}
                  </span>
                ))
              ) : (
                <span className="font-normal text-white/60">Sin letra: se ve el logo</span>
              )}
            </span>
            <span className={clsx('w-full px-2 py-1.5 text-xs font-semibold', selected ? 'bg-accent-soft text-accent-ink' : 'bg-surface-2 text-muted')}>{s.label}</span>
          </button>
        );
      })}
    </div>
  );
}
