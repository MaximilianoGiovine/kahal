'use client';

import { useQueryClient } from '@tanstack/react-query';
import { FileUp, Music2, Trash2, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Button, Field, Input, Select, Textarea } from '@/components/ui';
import { api } from '@/lib/api';
import { formatBytes, MEDIA_ACCEPT, qk, uploadMedia, type Media, type Song } from '@/lib/escenario/api';
import { EMPTY_SONG_ERROR, EXAMPLE_TEXT, FORMAT_HELP, KEYS, parseSong, partsSummary, type Key } from '@/lib/escenario/song';
import { SongImportDialog } from './song-import';

export interface SongDraft {
  title: string;
  author: string;
  key: Key;
  text: string;
}

/**
 * Editor de una canción: un solo cuadro de texto con letra y acordes, y el resumen en vivo de las partes.
 * `song: null` crea una nueva. `onDraft` informa cada cambio para la vista previa.
 */
export function SongEditor({
  song,
  existingTitles,
  onSaved,
  onCancel,
  onDeleted,
  onDraft,
}: {
  song: Song | null;
  existingTitles?: string[];
  onSaved: (song: Song) => void;
  onCancel: () => void;
  onDeleted?: () => void;
  onDraft?: (draft: SongDraft) => void;
}) {
  const qc = useQueryClient();
  const [title, setTitle] = useState(song?.title ?? '');
  const [author, setAuthor] = useState(song?.author ?? '');
  const [key, setKey] = useState<Key>(song?.key ?? 'C');
  const [text, setText] = useState(song?.text ?? '');
  const [track, setTrack] = useState<Media | null>(song?.track ?? null);
  const [uploading, setUploading] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState('');
  const [importing, setImporting] = useState(false);
  const trackInput = useRef<HTMLInputElement>(null);
  const textArea = useRef<HTMLTextAreaElement>(null);
  // Pistas subidas en esta edición: si se cancela, se borran para no dejar archivos sueltos.
  const uploaded = useRef<string[]>([]);

  const sections = useMemo(() => parseSong(text), [text]);

  useEffect(() => onDraft?.({ title, author, key, text }), [title, author, key, text]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!confirmDelete) return;
    const t = setTimeout(() => setConfirmDelete(false), 4000);
    return () => clearTimeout(t);
  }, [confirmDelete]);

  const discardUploads = (keep?: string | null) => {
    for (const id of uploaded.current) if (id !== keep) void api(`/worship/media/${id}`, { method: 'DELETE' }).catch(() => {});
    uploaded.current = [];
  };

  const pickTrack = async (file: File) => {
    setUploading(0);
    try {
      const media = await uploadMedia(file, 'TRACK', setUploading);
      uploaded.current.push(media.id);
      setTrack(media);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'No se pudo subir la pista');
    } finally {
      setUploading(null);
    }
  };

  const save = async () => {
    setError('');
    if (!title.trim()) return setError('Escribe el título de la canción.');
    if (!sections.length) return setError(EMPTY_SONG_ERROR);
    setSaving(true);
    try {
      const body = { title: title.trim(), author: author.trim() || undefined, key, text, trackId: track?.id ?? null };
      const saved = song ? await api<Song>(`/worship/songs/${song.id}`, { method: 'PUT', body }) : await api<Song>('/worship/songs', { method: 'POST', body });
      discardUploads(track?.id);
      qc.invalidateQueries({ queryKey: ['worship'] });
      toast.success(song ? 'Canción guardada' : 'Canción creada');
      onSaved(saved);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo guardar la canción');
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!song) return;
    if (!confirmDelete) return setConfirmDelete(true);
    try {
      await api(`/worship/songs/${song.id}`, { method: 'DELETE' });
      discardUploads();
      qc.invalidateQueries({ queryKey: ['worship'] });
      toast.success('Canción eliminada');
      onDeleted?.();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'No se pudo eliminar la canción');
    }
  };

  const insertExample = () => {
    setText((t) => (t.trim() ? `${t.replace(/\s+$/, '')}\n\n${EXAMPLE_TEXT}` : EXAMPLE_TEXT));
    textArea.current?.focus();
  };

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
        <Field label="Título">
          <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={160} placeholder="Nombre de la canción" autoFocus={!song} />
        </Field>
        <Field label="Tono">
          <Select value={key} onChange={(e) => setKey(e.target.value as Key)} className="sm:w-24">
            {KEYS.map((k) => (
              <option key={k}>{k}</option>
            ))}
          </Select>
        </Field>
      </div>
      <Field label="Autor (opcional)">
        <Input value={author} onChange={(e) => setAuthor(e.target.value)} maxLength={160} />
      </Field>

      <div>
        <div className="mb-1.5 flex flex-wrap items-center gap-2">
          <span className="mr-auto text-sm font-medium">Letra y acordes</span>
          <Button size="sm" variant="ghost" onClick={() => setImporting(true)}>
            <FileUp className="size-4" />
            Importar letra
          </Button>
          <Button size="sm" variant="ghost" onClick={insertExample}>
            Insertar ejemplo de formato
          </Button>
        </div>
        <Textarea
          ref={textArea}
          value={text}
          onChange={(e) => setText(e.target.value)}
          className="min-h-80 font-mono text-[13px] leading-relaxed"
          spellCheck={false}
          placeholder={'Verso 1\n[G]Cuando la noche [D]se hace larga\n\nCoro\n[C]Fiel eres, [G]Señor'}
          aria-label="Letra y acordes"
        />
        <p className="mt-1.5 text-sm">
          <span className="text-muted">Partes: </span>
          {sections.length ? <span className="font-medium">{partsSummary(sections)}</span> : <span className="text-subtle">ninguna todavía</span>}
        </p>
        <p className="mt-1 text-xs text-muted">{FORMAT_HELP}</p>
      </div>

      <div className="rounded-2xl border border-border bg-surface-2 p-3">
        <p className="mb-2 text-sm font-medium">Pista de audio (opcional)</p>
        {track ? (
          <div className="flex items-center gap-2 text-sm">
            <Music2 className="size-4 shrink-0 text-accent-ink" />
            <span className="truncate">{track.name}</span>
            <span className="text-xs text-muted">{formatBytes(track.size)}</span>
            <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setTrack(null)}>
              <X className="size-4" />
              Quitar
            </Button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="secondary" onClick={() => trackInput.current?.click()} loading={uploading !== null}>
              {uploading !== null ? `Subiendo ${Math.round(uploading * 100)} %` : 'Importar pista'}
            </Button>
            <span className="text-xs text-muted">MP3 o WAV. Suena desde el control sin cubrir la letra.</span>
          </div>
        )}
        <input
          ref={trackInput}
          type="file"
          accept={MEDIA_ACCEPT.TRACK}
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void pickTrack(file);
            e.target.value = '';
          }}
        />
      </div>

      {error && (
        <p className="rounded-xl bg-danger-soft px-3 py-2 text-sm text-danger" role="alert">
          {error}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={save} loading={saving} disabled={uploading !== null}>
          Guardar
        </Button>
        <Button
          variant="secondary"
          onClick={() => {
            discardUploads();
            onCancel();
          }}
        >
          Cancelar
        </Button>
        {song && (
          <Button variant={confirmDelete ? 'danger' : 'ghost'} className="ml-auto" onClick={remove}>
            <Trash2 className="size-4" />
            {confirmDelete ? '¿Seguro? Pulsa otra vez para eliminar' : 'Eliminar canción'}
          </Button>
        )}
      </div>

      <SongImportDialog
        open={importing}
        onClose={() => setImporting(false)}
        mode="single"
        existingTitles={existingTitles}
        onPick={(imported) => {
          if (!title.trim() || title === song?.title) setTitle(imported.title);
          if (imported.author && !author.trim()) setAuthor(imported.author);
          setKey(imported.key);
          setText(imported.text);
          toast.success('Letra importada. Revísala y guarda.');
        }}
      />
    </div>
  );
}

/** Pide una canción completa (con texto y pista). */
export const fetchSong = (id: string) => api<Song>(`/worship/songs/${id}`);
export const songQuery = (id: string) => ({ queryKey: qk.song(id), queryFn: () => fetchSong(id) });
