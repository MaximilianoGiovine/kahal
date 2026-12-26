'use client';

import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { ListPlus, Search } from 'lucide-react';
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { toast } from 'sonner';
import { Button, Input } from '@/components/ui';
import { api } from '@/lib/api';
import { qk, type SongSummary } from '@/lib/escenario/api';

/** Más resultados no ayudan a elegir: conviene escribir otra palabra. */
const MAX_RESULTS = 40;
const DEBOUNCE_MS = 200;

type SongAction = (song: SongSummary) => void | Promise<void>;

/**
 * Buscador de canciones de la biblioteca de la iglesia por título, autor o letra, con teclado.
 * Lo usan En vivo y Preparar; cada uno decide qué pasa al elegir. Si la acción falla, queda abierto para reintentar.
 */
export function SongSearch({
  onPick,
  pickTitle,
  hint,
  canPick = () => true,
  tagOf,
  secondary,
  keepFocus = false,
  className,
}: {
  onPick: SongAction;
  pickTitle: string;
  /** Ayuda al pie de los resultados. */
  hint: string;
  canPick?: (song: SongSummary) => boolean;
  tagOf?: (song: SongSummary) => string | null;
  secondary?: { label: string; title: string; onClick: SongAction };
  /** Deja el foco en el campo después de elegir, para seguir agregando. */
  keepFocus?: boolean;
  className?: string;
}) {
  const listId = useId();
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [text, setText] = useState('');
  const [term, setTerm] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setTerm(text.trim()), DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [text]);

  const { data, error, isPlaceholderData } = useQuery({
    queryKey: qk.songs(term),
    queryFn: () => api<SongSummary[]>('/worship/songs', { query: { q: term } }),
    enabled: open,
    placeholderData: (prev) => prev,
  });
  const results = (data ?? []).slice(0, MAX_RESULTS);
  /** Los resultados son los de lo escrito: Enter no debe proyectar una canción de la búsqueda anterior. */
  const fresh = !!data && !isPlaceholderData && term === text.trim();
  useEffect(() => setActive(0), [term]);

  // "/" lleva al buscador desde cualquier parte de la pantalla.
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName))) return;
      e.preventDefault();
      input.current?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => !root.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [open]);

  const close = (focus = false) => {
    setOpen(false);
    setText('');
    setTerm('');
    // Sin el foco en el campo, las flechas vuelven a manejar la proyección.
    if (focus) input.current?.focus();
    else input.current?.blur();
  };

  const run = async (song: SongSummary, action: SongAction) => {
    if (busy || (action === onPick && !canPick(song))) return;
    setBusy(true);
    try {
      await action(song);
      close(keepFocus);
      // El foco vuelve a abrir la lista: al terminar de elegir queda cerrada.
      setOpen(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'No se pudo agregar la canción');
    } finally {
      setBusy(false);
    }
  };

  const move = (to: number) => {
    setActive(to);
    document.getElementById(`${listId}-${to}`)?.scrollIntoView({ block: 'nearest' });
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
    } else if (e.key === 'ArrowDown' && results.length) {
      e.preventDefault();
      move(Math.min(active + 1, results.length - 1));
    } else if (e.key === 'ArrowUp' && results.length) {
      e.preventDefault();
      move(Math.max(active - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (open && fresh && results[active]) void run(results[active], onPick);
    }
  };

  return (
    <div ref={root} className={clsx('relative', open && 'z-30', className)}>
      <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-subtle" />
      <Input
        ref={input}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onKeyDown={onKeyDown}
        maxLength={100}
        autoComplete="off"
        placeholder="Buscar una canción por título, autor o letra"
        className="pl-9"
        role="combobox"
        aria-label="Buscar una canción de la biblioteca"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={open && results[active] ? `${listId}-${active}` : undefined}
      />
      {open && (
        <div className="glass-strong absolute inset-x-0 top-full mt-2 overflow-hidden rounded-2xl">
          <ul id={listId} className={clsx('max-h-[min(24rem,55vh)] overflow-y-auto p-1.5 transition-opacity', !fresh && 'opacity-60')} aria-label="Canciones">
            {results.map((song, i) => {
              const tag = tagOf?.(song);
              const usable = canPick(song);
              return (
                <li key={song.id} id={`${listId}-${i}`} className={clsx('flex items-center gap-2 rounded-xl pr-2', i === active ? 'bg-accent-soft' : 'hover:bg-surface-2')}>
                  <button
                    type="button"
                    onClick={() => void run(song, onPick)}
                    disabled={!usable || busy}
                    title={usable ? pickTitle : 'Esta canción no está en el servicio'}
                    className="min-w-0 flex-1 px-3 py-2 text-left disabled:opacity-50"
                  >
                    <span className="flex items-center gap-2 text-sm">
                      <span className="truncate font-medium">{song.title}</span>
                      <span className="shrink-0 text-xs text-muted">{song.key}</span>
                      {tag && <span className="shrink-0 text-xs text-accent-ink">{tag}</span>}
                    </span>
                    <span className="block truncate text-xs text-muted">{[song.author, term && song.matchLine ? `«${song.matchLine}»` : song.firstLine].filter(Boolean).join(' · ')}</span>
                  </button>
                  {secondary && (
                    <Button size="sm" variant="ghost" onClick={() => void run(song, secondary.onClick)} disabled={busy} title={secondary.title} aria-label={`${secondary.label}: ${song.title}`}>
                      <ListPlus className="size-4" />
                      <span className="hidden sm:inline">{secondary.label}</span>
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
          {error ? (
            <p className="px-4 pb-4 text-sm text-danger" role="alert">
              No se pudo buscar. Revisa la conexión.
            </p>
          ) : !data ? (
            <p className="px-4 pb-4 text-sm text-muted">Buscando…</p>
          ) : !results.length ? (
            <p className="px-4 pb-4 text-sm text-muted">{term ? 'No hay canciones que coincidan.' : 'La biblioteca todavía no tiene canciones.'}</p>
          ) : (
            <p className="border-t border-border px-4 py-2 text-xs text-subtle">
              {data.length > MAX_RESULTS && `${MAX_RESULTS} de ${data.length} canciones: escribe más para acotar. `}
              {hint}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
