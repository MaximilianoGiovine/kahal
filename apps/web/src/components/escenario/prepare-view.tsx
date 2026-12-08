'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { ArrowDown, ArrowUp, Pencil, Plus, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { Button, Card, Field, Input, Select } from '@/components/ui';
import { api } from '@/lib/api';
import { MEDIA_ACCEPT, qk, uploadMedia, type Bundle, type Media, type Service, type ServiceItem, type Song, type SongSummary } from '@/lib/escenario/api';
import { toLiveItems, useStageSettings } from '@/lib/escenario/hooks';
import { INITIAL_STATE, partCount, projState, type LiveState } from '@/lib/escenario/live';
import { AppearancePanel } from './appearance-panel';
import { SlideStrip } from './slide-strip';
import { ProjectionSurface } from './projection-surface';
import { SongEditor, type SongDraft } from './song-editor';
import { StageToolbar, StageView } from './stage-view';

type Editing = { song: Song | null; itemIndex: number | null } | null;

/**
 * Preparar: armar el servicio, editar canciones y elegir fondo y logo. A la derecha, la proyección y la vista
 * de músicos como vista previa, sin controles de transporte.
 */
export function PrepareView({ serviceId, bundle }: { serviceId: string; bundle: Bundle }) {
  const qc = useQueryClient();
  const settings = useStageSettings();
  const service = bundle.service;
  const [editing, setEditing] = useState<Editing>(null);
  const [draft, setDraft] = useState<SongDraft | null>(null);
  const [preview, setPreview] = useState<{ itemIndex: number; sectionIndex: number }>({ itemIndex: 0, sectionIndex: 0 });
  const editorRef = useRef<HTMLDivElement>(null);

  const { data: songs = [] } = useQuery({ queryKey: qk.songs(), queryFn: () => api<SongSummary[]>('/worship/songs') });
  const { data: videos = [] } = useQuery({ queryKey: qk.media('SERVICE_VIDEO'), queryFn: () => api<Media[]>('/worship/media', { query: { purpose: 'SERVICE_VIDEO' } }) });
  const { data: decks = [] } = useQuery({ queryKey: qk.media('PRESENTATION'), queryFn: () => api<Media[]>('/worship/media', { query: { purpose: 'PRESENTATION' } }) });

  const saveService = async (patch: { name?: string; date?: string | null; items?: ServiceItem[] }) => {
    const body = {
      ...(patch.name !== undefined && { name: patch.name }),
      ...(patch.date !== undefined && { date: patch.date }),
      ...(patch.items && { items: patch.items.map((i) => (i.kind === 'song' ? { kind: 'song', songId: i.song.id } : { kind: i.kind, mediaId: i.media.id })) }),
    };
    // Optimista: la lista cambia al instante y se corrige si falla.
    if (patch.items) qc.setQueryData<Bundle>(qk.bundle(serviceId), (b) => b && { ...b, service: { ...b.service, items: patch.items! } });
    try {
      await api<Service>(`/worship/services/${serviceId}`, { method: 'PUT', body });
      qc.invalidateQueries({ queryKey: qk.bundle(serviceId) });
      qc.invalidateQueries({ queryKey: qk.services });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'No se pudo guardar el servicio');
      qc.invalidateQueries({ queryKey: qk.bundle(serviceId) });
    }
  };

  const items = service.items;
  const move = (from: number, to: number) => {
    if (to < 0 || to >= items.length) return;
    const next = [...items];
    const [it] = next.splice(from, 1);
    next.splice(to, 0, it);
    void saveService({ items: next });
  };
  const removeItem = (index: number) => void saveService({ items: items.filter((_, i) => i !== index) });

  const addSong = async (songId: string) => {
    const song = await qc.fetchQuery({ queryKey: qk.song(songId), queryFn: () => api<Song>(`/worship/songs/${songId}`) });
    void saveService({ items: [...items, { id: `tmp-${Date.now()}`, kind: 'song', song }] });
    setPreview({ itemIndex: items.length, sectionIndex: 0 });
  };
  const addVideo = (media: Media) => void saveService({ items: [...items, { id: `tmp-${Date.now()}`, kind: 'video', media }] });
  const addDeck = (media: Media) => {
    void saveService({ items: [...items, { id: `tmp-${Date.now()}`, kind: 'slides', media }] });
    setPreview({ itemIndex: items.length, sectionIndex: 0 });
  };
  const retryDeck = async (media: Media) => {
    try {
      await api(`/worship/media/${media.id}/retry`, { method: 'POST' });
      qc.invalidateQueries({ queryKey: qk.bundle(serviceId) });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'No se pudo reintentar');
    }
  };

  const startEditing = (next: Editing) => {
    setEditing(next);
    setDraft(null);
    if (next?.itemIndex != null) setPreview({ itemIndex: next.itemIndex, sectionIndex: 0 });
    setTimeout(() => editorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
  };

  // Vista previa: el elemento elegido o, mientras se edita, el borrador de la canción.
  const previewItems = useMemo(() => {
    const base = editing && draft && editing.itemIndex == null ? [] : service.items;
    const list: ServiceItem[] = base.map((it, i) =>
      editing && draft && editing.itemIndex === i && it.kind === 'song' ? { ...it, song: { ...it.song, title: draft.title, key: draft.key, text: draft.text } } : it,
    );
    if (editing && draft && editing.itemIndex == null) {
      list.push({ id: 'draft', kind: 'song', song: { id: 'draft', title: draft.title || 'Nueva canción', author: null, key: draft.key, text: draft.text, updatedAt: '', track: null } });
    }
    return list;
  }, [service.items, editing, draft]);
  const liveItems = useMemo(() => toLiveItems(previewItems), [previewItems]);
  const previewIndex = editing && draft && editing.itemIndex == null ? previewItems.length - 1 : Math.min(preview.itemIndex, Math.max(0, previewItems.length - 1));
  const previewItem = liveItems[previewIndex];
  const sectionIndex = previewItem?.kind === 'song' || previewItem?.kind === 'slides' ? Math.min(preview.sectionIndex, Math.max(0, partCount(previewItem) - 1)) : 0;
  const previewState: LiveState = { ...INITIAL_STATE, itemIndex: previewIndex, sectionIndex };
  const proj = projState(liveItems, previewState);
  const previewSong = previewItems[previewIndex]?.kind === 'song' ? (previewItems[previewIndex] as Extract<ServiceItem, { kind: 'song' }>).song : null;

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
      <div className="space-y-4">
        <Step n={1} title="Armar el servicio">
          <ServiceMeta service={service} onSave={saveService} />
          <ol className="mt-4 space-y-1.5">
            {items.map((item, i) => (
              <li
                key={item.id}
                className={clsx('flex items-center gap-2 rounded-xl border px-2.5 py-1.5 text-sm', i === previewIndex && !editing ? 'border-accent/60 bg-accent-soft' : 'border-border bg-surface-2')}
              >
                <button className="flex min-w-0 flex-1 items-center gap-2 text-left" onClick={() => setPreview({ itemIndex: i, sectionIndex: 0 })} title="Ver en la vista previa">
                  <span className="w-4 shrink-0 text-center text-accent-ink" aria-hidden>
                    {item.kind === 'song' ? '♪' : item.kind === 'slides' ? '▣' : '▶'}
                  </span>
                  <span className="truncate">{item.kind === 'song' ? item.song.title : item.media.name}</span>
                  {item.kind === 'song' && <span className="shrink-0 text-xs text-muted">{item.song.key}</span>}
                  {item.kind === 'slides' && <DeckStatus media={item.media} />}
                </button>
                {item.kind === 'slides' && item.media.status === 'FAILED' && (
                  <Button size="sm" variant="ghost" onClick={() => retryDeck(item.media)}>
                    Reintentar
                  </Button>
                )}
                {item.kind === 'song' && (
                  <IconButton label="Editar" onClick={() => startEditing({ song: item.song, itemIndex: i })}>
                    <Pencil className="size-3.5" />
                  </IconButton>
                )}
                <IconButton label="Subir" onClick={() => move(i, i - 1)} disabled={i === 0}>
                  <ArrowUp className="size-3.5" />
                </IconButton>
                <IconButton label="Bajar" onClick={() => move(i, i + 1)} disabled={i === items.length - 1}>
                  <ArrowDown className="size-3.5" />
                </IconButton>
                <IconButton label="Quitar del servicio" onClick={() => removeItem(i)}>
                  <X className="size-3.5" />
                </IconButton>
              </li>
            ))}
            {!items.length && <li className="rounded-xl border border-dashed border-border px-3 py-4 text-center text-sm text-muted">Todavía no hay nada. Agrega canciones o videos.</li>}
          </ol>
          <AddItemRow songs={songs} videos={videos} decks={decks} onAddSong={addSong} onAddVideo={addVideo} onAddDeck={addDeck} />
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" onClick={() => startEditing({ song: null, itemIndex: null })}>
              <Plus className="size-4" />
              Nueva canción
            </Button>
            <VideoUploadButton
              onUploaded={(media) => {
                qc.invalidateQueries({ queryKey: qk.media('SERVICE_VIDEO') });
                addVideo(media);
              }}
            />
            <PresentationUploadButton
              onUploaded={(media) => {
                qc.invalidateQueries({ queryKey: qk.media('PRESENTATION') });
                addDeck(media);
              }}
            />
          </div>
        </Step>

        {editing && (
          <div ref={editorRef} className="scroll-mt-24">
            <Step n={2} title={editing.song ? 'Editar canción' : 'Nueva canción'}>
              <SongEditor
                key={editing.song?.id ?? 'new'}
                song={editing.song}
                existingTitles={songs.map((s) => s.title)}
                onDraft={setDraft}
                onCancel={() => setEditing(null)}
                onDeleted={() => setEditing(null)}
                onSaved={(saved) => {
                  // Una canción nueva se agrega al final del servicio.
                  if (!editing.song) {
                    void saveService({ items: [...items, { id: `tmp-${Date.now()}`, kind: 'song', song: saved }] });
                    setPreview({ itemIndex: items.length, sectionIndex: 0 });
                  }
                  setEditing(null);
                }}
              />
            </Step>
          </div>
        )}

        <Step n={editing ? 3 : 2} title="Fondo y logo">
          <AppearancePanel appearance={bundle.appearance} />
        </Step>
      </div>

      <div className="space-y-4 xl:sticky xl:top-28 xl:self-start">
        <Card className="p-4">
          <div className="mb-3 flex items-center gap-2">
            <h2 className="font-display mr-auto font-semibold">Proyección</h2>
            <span className="text-xs text-muted">Vista previa</span>
          </div>
          <ProjectionSurface appearance={bundle.appearance} proj={proj} className="aspect-video w-full" />
          {previewItem?.kind === 'slides' && previewItem.count > 0 && (
            <SlideStrip mediaId={previewItem.mediaId} count={previewItem.count} current={sectionIndex} onSelect={(i) => setPreview({ itemIndex: previewIndex, sectionIndex: i })} />
          )}
          {previewItem?.kind === 'song' && previewItem.sections.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-1.5">
              {previewItem.sections.map((s) => (
                <button
                  key={s.i}
                  onClick={() => setPreview({ itemIndex: previewIndex, sectionIndex: s.i })}
                  title={s.label}
                  className={clsx(
                    'min-w-9 rounded-lg border px-2 py-1 text-xs font-semibold transition',
                    s.i === sectionIndex ? 'border-accent bg-accent-soft text-accent-ink' : 'border-border bg-surface-2 text-muted hover:text-fg',
                  )}
                >
                  {s.ab}
                </button>
              ))}
            </div>
          )}
        </Card>
        <Card className="p-4">
          <h2 className="font-display mb-3 font-semibold">Músicos</h2>
          <StageToolbar settings={settings} songId={previewSong?.id} songKey={previewSong?.key} zoom={false} className="mb-3" />
          <StageView items={liveItems} serviceItems={previewItems} state={previewState} settings={settings} baseSize={16} layout="card" />
        </Card>
      </div>
    </div>
  );
}

function Step({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <Card className="p-4 sm:p-5">
      <h2 className="font-display mb-3 flex items-center gap-2 font-semibold">
        <span className="bg-accent-gradient flex size-6 items-center justify-center rounded-full text-xs text-accent-fg">{n}</span>
        {title}
      </h2>
      {children}
    </Card>
  );
}

function IconButton({ label, onClick, disabled, children }: { label: string; onClick: () => void; disabled?: boolean; children: ReactNode }) {
  return (
    <button onClick={onClick} disabled={disabled} title={label} aria-label={label} className="rounded-lg p-1.5 text-muted transition hover:bg-surface-3 hover:text-fg disabled:opacity-30">
      {children}
    </button>
  );
}

function ServiceMeta({ service, onSave }: { service: Service; onSave: (p: { name?: string; date?: string | null }) => Promise<void> }) {
  const [name, setName] = useState(service.name);
  useEffect(() => setName(service.name), [service.name]);
  const saveName = () => {
    if (name.trim() && name.trim() !== service.name) void onSave({ name: name.trim() });
    else setName(service.name);
  };
  return (
    <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
      <Field label="Nombre">
        <Input value={name} onChange={(e) => setName(e.target.value)} onBlur={saveName} onKeyDown={(e) => e.key === 'Enter' && saveName()} maxLength={120} />
      </Field>
      <Field label="Fecha">
        <Input type="date" value={service.date?.slice(0, 10) ?? ''} onChange={(e) => void onSave({ date: e.target.value ? `${e.target.value}T00:00:00.000Z` : null })} className="sm:w-44" />
      </Field>
    </div>
  );
}

function AddItemRow({
  songs,
  videos,
  decks,
  onAddSong,
  onAddVideo,
  onAddDeck,
}: {
  songs: SongSummary[];
  videos: Media[];
  decks: Media[];
  onAddSong: (id: string) => Promise<void>;
  onAddVideo: (m: Media) => void;
  onAddDeck: (m: Media) => void;
}) {
  const [value, setValue] = useState('');
  const [adding, setAdding] = useState(false);
  const add = async () => {
    if (!value) return;
    const [kind, id] = value.split(':');
    setAdding(true);
    try {
      if (kind === 'song') await onAddSong(id);
      else if (kind === 'slides') {
        const media = decks.find((d) => d.id === id);
        if (media) onAddDeck(media);
      } else {
        const media = videos.find((v) => v.id === id);
        if (media) onAddVideo(media);
      }
      setValue('');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'No se pudo agregar');
    } finally {
      setAdding(false);
    }
  };
  return (
    <div className="mt-3 flex gap-2">
      <Select value={value} onChange={(e) => setValue(e.target.value)} aria-label="Canción o video para agregar">
        <option value="">{songs.length || videos.length || decks.length ? 'Elige una canción, un video o una presentación…' : 'Primero crea o importa canciones'}</option>
        {songs.length > 0 && (
          <optgroup label="Canciones">
            {songs.map((s) => (
              <option key={s.id} value={`song:${s.id}`}>
                {s.title}
                {s.author ? ` · ${s.author}` : ''}
              </option>
            ))}
          </optgroup>
        )}
        {videos.length > 0 && (
          <optgroup label="Videos">
            {videos.map((v) => (
              <option key={v.id} value={`video:${v.id}`}>
                {v.name}
              </option>
            ))}
          </optgroup>
        )}
        {decks.length > 0 && (
          <optgroup label="Presentaciones">
            {decks.map((d) => (
              <option key={d.id} value={`slides:${d.id}`}>
                {d.name}
                {d.status === 'READY' && d.pageCount ? ` · ${d.pageCount} diapositivas` : ''}
              </option>
            ))}
          </optgroup>
        )}
      </Select>
      <Button variant="secondary" onClick={add} disabled={!value} loading={adding}>
        Agregar
      </Button>
    </div>
  );
}

export function VideoUploadButton({ onUploaded, label = 'Video' }: { onUploaded: (media: Media) => void; label?: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const pick = async (file: File) => {
    setProgress(0);
    try {
      const media = await uploadMedia(file, 'SERVICE_VIDEO', setProgress);
      toast.success('Video importado');
      onUploaded(media);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'No se pudo subir el video');
    } finally {
      setProgress(null);
    }
  };
  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => input.current?.click()} loading={progress !== null}>
        {progress === null && <Plus className="size-4" />}
        {progress !== null ? `Subiendo ${Math.round(progress * 100)} %` : label}
      </Button>
      <input
        ref={input}
        type="file"
        accept={MEDIA_ACCEPT.SERVICE_VIDEO}
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void pick(file);
          e.target.value = '';
        }}
      />
    </>
  );
}

/** Estado de una presentación: se convierte en el servidor después de subirla. */
export function DeckStatus({ media }: { media: Media }) {
  if (media.status === 'PROCESSING') return <span className="shrink-0 animate-pulse text-xs text-muted">Convirtiendo…</span>;
  if (media.status === 'FAILED')
    return (
      <span className="shrink-0 text-xs text-danger" title={media.error ?? undefined}>
        No se pudo convertir
      </span>
    );
  return <span className="shrink-0 text-xs text-muted">{media.pageCount} diap.</span>;
}

/** Sube un PowerPoint, Impress o PDF. El servidor lo convierte en una imagen por diapositiva. */
export function PresentationUploadButton({ onUploaded, label = 'Presentación' }: { onUploaded: (media: Media) => void; label?: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const pick = async (file: File) => {
    setProgress(0);
    try {
      const media = await uploadMedia(file, 'PRESENTATION', setProgress);
      toast.success('Presentación subida. Se está convirtiendo en diapositivas.');
      onUploaded(media);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'No se pudo subir la presentación');
    } finally {
      setProgress(null);
    }
  };
  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => input.current?.click()} loading={progress !== null} title="PowerPoint (.pptx, .ppt), Impress (.odp) o PDF">
        {progress === null && <Plus className="size-4" />}
        {progress !== null ? `Subiendo ${Math.round(progress * 100)} %` : label}
      </Button>
      <input
        ref={input}
        type="file"
        accept={MEDIA_ACCEPT.PRESENTATION}
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void pick(file);
          e.target.value = '';
        }}
      />
    </>
  );
}
