'use client';

import { useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { ChevronDown, FileUp, Sparkles, Trash2 } from 'lucide-react';
import { useRef, useState, type DragEvent } from 'react';
import { toast } from 'sonner';
import { Dialog } from '@/components/dialog';
import { Badge, Button, Checkbox, Input, Select, Textarea } from '@/components/ui';
import { api } from '@/lib/api';
import { qk } from '@/lib/escenario/api';
import { useStageSettings } from '@/lib/escenario/hooks';
import { FORMAT_LABEL, importSongs, SERVER_EXTENSIONS, TEXT_EXTENSIONS, type ImportedSong } from '@/lib/escenario/import';
import { KEYS, parseSong, partsSummary, type Key } from '@/lib/escenario/song';
import { SongSheet, StageToolbar } from './stage-view';

interface Row extends ImportedSong {
  uid: string;
  source: string;
  include: boolean;
  duplicate: boolean;
}

const ACCEPT = [...TEXT_EXTENSIONS, ...SERVER_EXTENSIONS].map((e) => `.${e}`).join(',');
/** Tandas de importación: hasta 50 canciones y unos 600 KB, por debajo del límite de 1 MB de la API. */
const CHUNK_SONGS = 50;
const CHUNK_BYTES = 600_000;

function chunks<T>(list: T[]) {
  const out: T[][] = [];
  let current: T[] = [];
  let bytes = 0;
  for (const item of list) {
    const size = new Blob([JSON.stringify(item)]).size;
    if (current.length && (current.length >= CHUNK_SONGS || bytes + size > CHUNK_BYTES)) {
      out.push(current);
      current = [];
      bytes = 0;
    }
    current.push(item);
    bytes += size;
  }
  if (current.length) out.push(current);
  return out;
}

/** Lee un archivo de texto en UTF-8 o, si no lo es, en Windows-1252 (muchos cancioneros viejos de Windows). */
async function readText(file: File) {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(buffer);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(buffer);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    return new TextDecoder('windows-1252').decode(buffer);
  }
}

async function fileToSongs(file: File): Promise<ImportedSong[]> {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  if (SERVER_EXTENSIONS.includes(ext)) {
    const fd = new FormData();
    fd.append('file', file);
    const { text } = await api<{ text: string }>('/worship/songs/extract', { method: 'POST', body: fd });
    return importSongs(text, file.name);
  }
  if (file.size > 2 * 1024 * 1024) throw new Error(`${file.name}: el archivo es demasiado grande para una letra`);
  return importSongs(await readText(file), file.name);
}

/**
 * Importa letras con acordes desde archivos (texto, ChordPro, OpenSong, OpenLyrics, Word, PDF) o texto pegado.
 * `library`: varias canciones a la biblioteca. `single`: una canción para el editor.
 */
export function SongImportDialog({
  open,
  onClose,
  mode,
  existingTitles = [],
  onPick,
}: {
  open: boolean;
  onClose: () => void;
  mode: 'library' | 'single';
  existingTitles?: string[];
  onPick?: (song: ImportedSong) => void;
}) {
  const qc = useQueryClient();
  const [rows, setRows] = useState<Row[]>([]);
  const [pasted, setPasted] = useState('');
  const [reading, setReading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const known = new Set(existingTitles.map((t) => t.trim().toLowerCase()));

  const reset = () => {
    setRows([]);
    setPasted('');
    setExpanded(null);
  };
  const close = () => {
    reset();
    onClose();
  };

  const add = (songs: ImportedSong[], source: string) => {
    const batch = songs.map((s, i): Row => {
      const duplicate = known.has(s.title.trim().toLowerCase());
      return { ...s, uid: `${Date.now()}-${Math.random().toString(36).slice(2)}-${i}`, source, include: !duplicate, duplicate };
    });
    setRows((prev) => (mode === 'single' ? batch : [...prev, ...batch]));
    if (batch.length === 1) setExpanded(batch[0].uid);
    return batch.length;
  };

  const readFiles = async (files: FileList | File[]) => {
    const list = Array.from(files).slice(0, mode === 'single' ? 1 : 200);
    if (!list.length) return;
    setReading(true);
    let found = 0;
    const failed: string[] = [];
    for (const file of list) {
      try {
        const songs = await fileToSongs(file);
        if (!songs.length) failed.push(`${file.name}: no tiene letra`);
        found += add(songs, file.name);
      } catch (e) {
        failed.push(e instanceof Error ? (e.message.startsWith(file.name) ? e.message : `${file.name}: ${e.message}`) : file.name);
      }
    }
    setReading(false);
    if (failed.length) toast.error(failed.slice(0, 3).join('\n') + (failed.length > 3 ? `\n…y ${failed.length - 3} más` : ''));
    else if (found && mode === 'library') toast.success(found === 1 ? 'Se encontró 1 canción' : `Se encontraron ${found} canciones`);
  };

  const interpretPasted = () => {
    const songs = importSongs(pasted);
    if (!songs.length) return toast.error('Pega una letra para interpretarla');
    add(songs, 'Texto pegado');
    setPasted('');
  };

  const update = (uid: string, patch: Partial<Row>) => setRows((prev) => prev.map((r) => (r.uid === uid ? { ...r, ...patch } : r)));

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    void readFiles(e.dataTransfer.files);
  };

  const selected = rows.filter((r) => r.include && r.text.trim() && r.title.trim());

  const importAll = async () => {
    if (!selected.length) return;
    setSaving(true);
    try {
      const songs = selected.map((r) => ({ title: r.title.trim(), author: r.author.trim() || undefined, key: r.key, text: r.text }));
      for (const batch of chunks(songs)) await api('/worship/songs/import', { method: 'POST', body: { songs: batch } });
      toast.success(selected.length === 1 ? 'Canción importada' : `${selected.length} canciones importadas`);
      qc.invalidateQueries({ queryKey: ['worship', 'songs'] });
      close();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'No se pudieron importar las canciones');
      qc.invalidateQueries({ queryKey: qk.songs() });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={close}
      size="lg"
      title={mode === 'single' ? 'Importar letra' : 'Importar canciones'}
      description="Kahal reconoce los acordes, las partes y el tono, y lo convierte al formato de Escenario."
      footer={
        <>
          <Button variant="secondary" onClick={close}>
            Cancelar
          </Button>
          {mode === 'library' && (
            <Button onClick={importAll} loading={saving} disabled={!selected.length}>
              {selected.length === 1 ? 'Importar 1 canción' : `Importar ${selected.length} canciones`}
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-4">
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          className={clsx('rounded-2xl border-2 border-dashed px-4 py-5 text-center transition', dragging ? 'border-accent bg-accent-soft' : 'border-border bg-surface-2')}
        >
          <FileUp className="mx-auto size-6 text-accent-ink" />
          <p className="mt-2 text-sm font-medium">{mode === 'single' ? 'Arrastra un archivo aquí' : 'Arrastra archivos aquí'}</p>
          <p className="mt-0.5 text-xs text-muted">Texto, ChordPro, OpenSong, OpenLyrics, Word o PDF</p>
          <Button variant="secondary" size="sm" className="mt-3" onClick={() => fileInput.current?.click()} loading={reading}>
            Elegir {mode === 'single' ? 'archivo' : 'archivos'}
          </Button>
          <input
            ref={fileInput}
            type="file"
            accept={ACCEPT}
            multiple={mode === 'library'}
            className="hidden"
            onChange={(e) => {
              if (e.target.files) void readFiles(e.target.files);
              e.target.value = '';
            }}
          />
        </div>

        <div>
          <Textarea
            value={pasted}
            onChange={(e) => setPasted(e.target.value)}
            placeholder={'O pega aquí la letra, con los acordes encima o entre corchetes.\n\nCoro\nC          G\nFiel eres, Señor'}
            className="min-h-32 font-mono text-[13px] leading-relaxed"
            spellCheck={false}
          />
          <div className="mt-2 flex justify-end">
            <Button variant="secondary" size="sm" onClick={interpretPasted} disabled={!pasted.trim()}>
              <Sparkles className="size-4" />
              Interpretar
            </Button>
          </div>
        </div>

        {rows.length > 0 && (
          <div className="space-y-2">
            <p className="text-sm font-medium">{mode === 'single' ? 'Resultado' : `Canciones encontradas (${rows.length})`}</p>
            {rows.map((row) => (
              <ImportRow
                key={row.uid}
                row={row}
                mode={mode}
                expanded={expanded === row.uid}
                onToggle={() => setExpanded((v) => (v === row.uid ? null : row.uid))}
                onChange={(patch) => update(row.uid, patch)}
                onRemove={() => setRows((prev) => prev.filter((r) => r.uid !== row.uid))}
                onPick={() => {
                  onPick?.(row);
                  close();
                }}
              />
            ))}
          </div>
        )}
      </div>
    </Dialog>
  );
}

function ImportRow({
  row,
  mode,
  expanded,
  onToggle,
  onChange,
  onRemove,
  onPick,
}: {
  row: Row;
  mode: 'library' | 'single';
  expanded: boolean;
  onToggle: () => void;
  onChange: (patch: Partial<Row>) => void;
  onRemove: () => void;
  onPick: () => void;
}) {
  const settings = useStageSettings();
  const [editing, setEditing] = useState(false);
  const sections = parseSong(row.text);
  return (
    <div className={clsx('rounded-2xl border border-border bg-surface-2', !row.include && mode === 'library' && 'opacity-60')}>
      <div className="flex flex-wrap items-center gap-2 p-3">
        {mode === 'library' && <Checkbox label="" checked={row.include} onChange={(e) => onChange({ include: e.target.checked })} aria-label="Incluir" />}
        <Input value={row.title} onChange={(e) => onChange({ title: e.target.value })} className="h-9 min-w-40 flex-1" aria-label="Título" maxLength={160} />
        <div className="w-20 shrink-0">
          <Select value={row.key} onChange={(e) => onChange({ key: e.target.value as Key, keyFound: true })} className="h-9" aria-label="Tono">
            {KEYS.map((k) => (
              <option key={k}>{k}</option>
            ))}
          </Select>
        </div>
        <button onClick={onToggle} className="rounded-lg p-1.5 text-muted hover:bg-surface-3 hover:text-fg" aria-label={expanded ? 'Ocultar vista previa' : 'Ver vista previa'}>
          <ChevronDown className={clsx('size-4 transition', expanded && 'rotate-180')} />
        </button>
        {mode === 'library' && (
          <button onClick={onRemove} className="rounded-lg p-1.5 text-muted hover:bg-surface-3 hover:text-danger" aria-label="Quitar de la lista">
            <Trash2 className="size-4" />
          </button>
        )}
        <div className="flex w-full flex-wrap items-center gap-1.5 text-xs text-muted">
          <Badge tone="accent">{FORMAT_LABEL[row.format]}</Badge>
          {sections.length ? <span>Partes: {partsSummary(sections)}</span> : <span className="text-danger">Sin partes con letra</span>}
          {!row.keyFound && <span>· Tono deducido de los acordes</span>}
          {row.duplicate && <Badge tone="warning">Ya existe en la biblioteca</Badge>}
          <span className="ml-auto truncate">{row.source}</span>
        </div>
      </div>
      {expanded && (
        <div className="border-t border-border p-3">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            {!editing && <StageToolbar settings={settings} songKey={row.key} />}
            <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setEditing((v) => !v)}>
              {editing ? 'Ver vista previa' : 'Corregir el texto'}
            </Button>
          </div>
          {editing ? (
            <Textarea value={row.text} onChange={(e) => onChange({ text: e.target.value })} className="min-h-72 font-mono text-[13px] leading-relaxed" spellCheck={false} />
          ) : (
            <div className="max-h-96 overflow-y-auto pr-1">
              <SongSheet text={row.text} songKey={row.key} settings={settings} />
            </div>
          )}
          {row.format === 'chords-over-lyrics' && <p className="mt-2 text-xs text-muted">Revisa que cada acorde quede sobre la sílaba correcta. Si no, corrige el texto.</p>}
        </div>
      )}
      {mode === 'single' && (
        <div className="flex justify-end border-t border-border p-3">
          <Button size="sm" onClick={onPick} disabled={!sections.length}>
            Usar esta letra
          </Button>
        </div>
      )}
    </div>
  );
}
