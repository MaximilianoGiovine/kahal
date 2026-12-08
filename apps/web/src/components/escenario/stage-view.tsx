'use client';

import clsx from 'clsx';
import { Minus, Plus } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Badge } from '@/components/ui';
import { slideUrl, type ServiceItem } from '@/lib/escenario/api';
import { displayChord, hasChords, parseLine, transposeKey, type ChordView } from '@/lib/escenario/chords';
import type { useStageSettings } from '@/lib/escenario/hooks';
import { itemIcon, MESSAGE_MS, projState, upNext, type LiveItem, type LiveState } from '@/lib/escenario/live';
import { parseSong, plain, type Key, type Section } from '@/lib/escenario/song';

type Settings = ReturnType<typeof useStageSettings>;

/** Una línea con sus acordes encima. En "Solo letra" se ocultan los acordes y las líneas que solo tenían acordes. */
export function ChordLine({ line, view, songKey, shift }: { line: string; view: ChordView; songKey: Key; shift: number }) {
  if (view === 'lyrics' || !hasChords(line)) {
    const text = view === 'lyrics' ? plain(line) : line;
    return text ? <p className="whitespace-pre-wrap">{text}</p> : null;
  }
  return (
    <p className="chord-line">
      {parseLine(line).map((seg, i) => (
        <span key={i} className="chord-seg">
          <span className="chord">{displayChord(seg.chord, view, songKey, shift)}</span>
          <span className="lyric">{seg.text || ' '}</span>
        </span>
      ))}
    </p>
  );
}

export function SectionBlock({ section, view, songKey, shift, maxLines }: { section: Section; view: ChordView; songKey: Key; shift: number; maxLines?: number }) {
  const lines = maxLines ? section.lines.slice(0, maxLines) : section.lines;
  return (
    <div className="space-y-1">
      {lines.map((line, i) => (
        <ChordLine key={i} line={line} view={view} songKey={songKey} shift={shift} />
      ))}
    </div>
  );
}

const VIEWS: { value: ChordView; label: string }[] = [
  { value: 'chords', label: 'Acordes' },
  { value: 'numbers', label: 'Números' },
  { value: 'lyrics', label: 'Solo letra' },
];

/** Vista, tono y tamaño: ajustes personales del músico, guardados solo en su dispositivo. */
export function StageToolbar({ settings, songId, songKey, zoom = true, className }: { settings: Settings; songId?: string; songKey?: Key; zoom?: boolean; className?: string }) {
  const { view, scale } = settings.settings;
  const shift = songId ? settings.shiftOf(songId) : 0;
  const shiftDisabled = !songId || view !== 'chords';
  return (
    <div className={clsx('flex flex-wrap items-center gap-2', className)}>
      <div role="tablist" className="inline-flex rounded-xl border border-border bg-surface-2 p-0.5">
        {VIEWS.map((v) => (
          <button
            key={v.value}
            role="tab"
            aria-selected={view === v.value}
            onClick={() => settings.setView(v.value)}
            className={clsx('rounded-lg px-2.5 py-1 text-xs font-medium transition', view === v.value ? 'bg-surface-3 text-fg' : 'text-muted hover:text-fg')}
          >
            {v.label}
          </button>
        ))}
      </div>
      <div className={clsx('inline-flex items-center rounded-xl border border-border bg-surface-2', shiftDisabled && 'opacity-50')}>
        <button className="p-1.5 text-muted hover:text-fg disabled:pointer-events-none" onClick={() => songId && settings.shift(songId, -1)} disabled={shiftDisabled} aria-label="Bajar medio tono">
          <Minus className="size-3.5" />
        </button>
        <span className="tabular min-w-16 text-center text-xs font-medium">
          Tono {songKey ? transposeKey(songKey, view === 'chords' ? shift : 0) : '–'}
          {view === 'chords' && shift !== 0 && <span className="text-muted"> ({shift > 0 ? `+${shift}` : shift})</span>}
        </span>
        <button className="p-1.5 text-muted hover:text-fg disabled:pointer-events-none" onClick={() => songId && settings.shift(songId, 1)} disabled={shiftDisabled} aria-label="Subir medio tono">
          <Plus className="size-3.5" />
        </button>
      </div>
      {zoom && (
        <div className="inline-flex items-center rounded-xl border border-border bg-surface-2">
          <button className="px-2 py-1 text-xs text-muted hover:text-fg" onClick={() => settings.zoom(-0.1)} aria-label="Achicar letra">
            A−
          </button>
          <span className="tabular w-10 text-center text-xs text-muted">{Math.round(scale * 100)}%</span>
          <button className="px-2 py-1 text-sm text-muted hover:text-fg" onClick={() => settings.zoom(0.1)} aria-label="Agrandar letra">
            A+
          </button>
        </div>
      )}
    </div>
  );
}

const PROJ_LABEL = { lyrics: 'letra', video: 'video', logo: 'logo', slide: 'diapositiva' } as const;

/**
 * Vista de los músicos: la parte actual grande con acordes y, debajo, lo que sigue.
 * Con `fullSong` (la vista de los músicos) muestra la canción completa y resalta la parte que se proyecta:
 * la hoja queda quieta y solo cambia la parte marcada. Las tarjetas del control y de Preparar usan la versión compacta.
 */
export function StageView({
  items,
  serviceItems,
  state,
  settings,
  baseSize = 21,
  fullSong = false,
  className,
}: {
  items: LiveItem[];
  serviceItems: ServiceItem[];
  state: LiveState;
  settings: Settings;
  /** Tamaño de letra al 100 %, en píxeles. */
  baseSize?: number;
  /** Canción completa con la parte actual resaltada, en vez de solo la parte actual. */
  fullSong?: boolean;
  className?: string;
}) {
  const item = items[state.itemIndex];
  const source = serviceItems[state.itemIndex];
  const song = source?.kind === 'song' ? source.song : null;
  const { view, scale } = settings.settings;
  const shift = song && view === 'chords' ? settings.shiftOf(song.id) : 0;
  const proj = projState(items, state);
  const next = upNext(items, state);
  const message = useTransientMessage(state);

  if (!item) {
    return (
      <div className={clsx('flex flex-col items-center justify-center py-16 text-center text-muted', className)}>
        <p className="font-medium text-fg">El servicio está vacío</p>
        <p className="mt-1 text-sm">Agrega canciones o videos en Preparar.</p>
      </div>
    );
  }

  const section = item.kind === 'song' ? item.sections[state.sectionIndex] : undefined;
  const nextSong = next.kind === 'section' ? song : null;

  return (
    <div className={clsx('relative', className)} style={{ fontSize: baseSize * scale }}>
      {message && (
        <div
          className={clsx(
            'bg-accent-gradient proj-fade z-10 rounded-xl px-4 py-3 text-center text-[0.9em] font-semibold text-accent-fg shadow-lg',
            // Con la canción completa el músico puede haber bajado: el aviso queda fijo debajo de la barra.
            fullSong ? 'sticky top-32 mb-2' : 'absolute inset-x-0 top-0',
          )}
          role="status"
        >
          {message}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2 text-sm" style={{ fontSize: 14 }}>
        <h3 className="font-display mr-auto truncate text-base font-semibold">
          {item.kind === 'song' ? item.title : `${itemIcon(item)} ${item.title}`}
        </h3>
        {song && <Badge tone="neutral">Tono {transposeKey(song.key, shift)}</Badge>}
        {state.trackPlaying && <Badge tone="success">♪ Pista sonando</Badge>}
        <Badge tone={proj.kind === 'lyrics' ? 'accent' : 'neutral'}>Congregación: {PROJ_LABEL[proj.kind]}</Badge>
      </div>

      {item.kind === 'song' && fullSong && (
        <FullSong sections={item.sections} current={state.sectionIndex} itemIndex={state.itemIndex} view={view} songKey={song?.key ?? 'C'} shift={shift} />
      )}

      {item.kind === 'song' && !fullSong && (
        <div className="mt-3 rounded-2xl border-2 border-accent/70 bg-surface-2 px-4 py-3 shadow-glow">
          {section ? (
            <>
              <p className="mb-2 flex items-center gap-2 text-[0.6em] font-semibold tracking-[0.15em] text-accent-ink uppercase">
                {section.label}
                {section.type === 'intro' && <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[0.9em] tracking-normal normal-case">solo músicos</span>}
              </p>
              <div className="font-medium">
                <SectionBlock section={section} view={view} songKey={song?.key ?? 'C'} shift={shift} />
              </div>
            </>
          ) : (
            <p className="text-[0.75em] text-muted">Esta canción no tiene letra todavía.</p>
          )}
        </div>
      )}

      {item.kind === 'slides' && (
        <div className="mt-3 rounded-2xl border-2 border-accent/70 bg-surface-2 p-3 shadow-glow">
          {item.count ? (
            <>
              <p className="mb-2 text-[0.6em] font-semibold tracking-[0.15em] text-accent-ink uppercase">
                Diapositiva {Math.min(state.sectionIndex, item.count - 1) + 1} de {item.count}
              </p>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={slideUrl(item.mediaId, Math.min(state.sectionIndex, item.count - 1))} alt="" className="aspect-video w-full rounded-lg bg-black object-contain" />
            </>
          ) : (
            <p className="text-[0.75em] text-muted">{source?.kind === 'slides' && source.media.status === 'FAILED' ? 'La presentación no se pudo convertir.' : 'La presentación se está preparando…'}</p>
          )}
        </div>
      )}

      {!(fullSong && next.kind === 'section') && (
        <div className="mt-3 rounded-2xl border border-border px-4 py-3 opacity-50">
          {next.kind === 'slide' ? (
            <>
              <p className="mb-1.5 text-[0.55em] font-semibold tracking-[0.15em] uppercase">Siguiente · Diapositiva {next.index + 1}</p>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={slideUrl(next.item.mediaId, next.index)} alt="" className="aspect-video w-1/2 rounded-md bg-black object-contain" />
            </>
          ) : next.kind === 'section' ? (
            <>
              <p className="mb-1 text-[0.55em] font-semibold tracking-[0.15em] uppercase">Siguiente · {next.section.label}</p>
              <div className="text-[0.85em]">
                <SectionBlock section={next.section} view={view} songKey={nextSong?.key ?? 'C'} shift={shift} maxLines={2} />
              </div>
            </>
          ) : next.kind === 'item' ? (
            <p className="text-[0.8em] font-medium">
              Sigue {itemIcon(next.item)} {next.item.title}
            </p>
          ) : (
            <p className="text-[0.8em] font-medium">Fin del servicio</p>
          )}
        </div>
      )}
    </div>
  );
}

/** Espacio que tapan la barra superior y la de avisos de la vista de músicos. */
const TOP_COVER = 140;
const BOTTOM_COVER = 130;

/**
 * La canción completa para los músicos, con la parte que ve la congregación resaltada.
 * Si esa parte queda fuera de la pantalla, la hoja se desplaza para mostrarla arriba; si se ve, no se mueve.
 */
function FullSong({ sections, current, itemIndex, view, songKey, shift }: { sections: Section[]; current: number; itemIndex: number; view: ChordView; songKey: Key; shift: number }) {
  const refs = useRef<(HTMLElement | null)[]>([]);
  useEffect(() => {
    const el = refs.current[current];
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const fits = rect.height <= window.innerHeight - TOP_COVER - BOTTOM_COVER;
    const hidden = rect.top < TOP_COVER || (fits ? rect.bottom > window.innerHeight - BOTTOM_COVER : rect.top > window.innerHeight - BOTTOM_COVER);
    if (hidden) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [current, itemIndex]);

  if (!sections.length) return <p className="mt-3 text-[0.75em] text-muted">Esta canción no tiene letra todavía.</p>;
  return (
    <div className="mt-3 space-y-2">
      {sections.map((s) => {
        const active = s.i === current;
        return (
          <section
            key={s.i}
            ref={(el) => {
              refs.current[s.i] = el;
            }}
            aria-current={active ? 'true' : undefined}
            className={clsx(
              'scroll-mt-36 rounded-2xl border-2 px-4 py-3 transition-colors duration-300',
              active ? 'border-accent/70 bg-surface-2 shadow-glow' : 'border-transparent',
            )}
          >
            <p className={clsx('mb-2 flex items-center gap-2 text-[0.6em] font-semibold tracking-[0.15em] uppercase', active ? 'text-accent-ink' : 'text-subtle')}>
              {s.label}
              {s.type === 'intro' && <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[0.9em] tracking-normal normal-case">solo músicos</span>}
              {active && <span className="rounded-full bg-accent px-2 py-0.5 text-[0.9em] tracking-normal text-accent-fg normal-case">en pantalla</span>}
            </p>
            <div className={clsx(active ? 'font-medium' : 'text-muted')}>
              <SectionBlock section={s} view={view} songKey={songKey} shift={shift} />
            </div>
          </section>
        );
      })}
    </div>
  );
}

/** El aviso del operador se ve 6 segundos, aunque se pierda el evento que lo limpia. */
function useTransientMessage(state: LiveState) {
  const [visible, setVisible] = useState<string | null>(null);
  useEffect(() => {
    if (!state.message) {
      setVisible(null);
      return;
    }
    setVisible(state.message);
    const t = setTimeout(() => setVisible(null), MESSAGE_MS);
    return () => clearTimeout(t);
  }, [state.message, state.messageSeq]);
  return visible;
}

/** Partes de una canción, memorizadas por texto: el cancionero las vuelve a pedir en cada render. */
const cache = new Map<string, Section[]>();
function parseSongMemo(text: string) {
  let hit = cache.get(text);
  if (!hit) {
    hit = parseSong(text);
    if (cache.size > 50) cache.clear();
    cache.set(text, hit);
  }
  return hit;
}

/** La canción completa con acordes, para el cancionero y la vista previa. */
export function SongSheet({ text, songKey, songId, settings, className }: { text: string; songKey: Key; songId?: string; settings: Settings; className?: string }) {
  const { view, scale } = settings.settings;
  const shift = songId && view === 'chords' ? settings.shiftOf(songId) : 0;
  const sections = parseSongMemo(text);
  if (!sections.length) return <p className="text-sm text-muted">Esta canción no tiene letra todavía.</p>;
  return (
    <div className={clsx('space-y-5', className)} style={{ fontSize: 17 * scale }}>
      {sections.map((s) => (
        <section key={s.i}>
          <p className="mb-1.5 text-[0.65em] font-semibold tracking-[0.15em] text-accent-ink uppercase">{s.label}</p>
          <SectionBlock section={s} view={view} songKey={songKey} shift={shift} />
        </section>
      ))}
    </div>
  );
}
