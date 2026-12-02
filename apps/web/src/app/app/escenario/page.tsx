'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, FileUp, Link2, ListMusic, MonitorPlay, Music2, Pencil, Plus, Presentation, RotateCcw, Search, Trash2, Video } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { AppearancePanel } from '@/components/escenario/appearance-panel';
import { copyStageLink } from '@/components/escenario/live-view';
import { ProjectionSurface } from '@/components/escenario/projection-surface';
import { DeckStatus, PresentationUploadButton, VideoUploadButton } from '@/components/escenario/prepare-view';
import { SlideStrip } from '@/components/escenario/slide-strip';
import { SongEditor, songQuery } from '@/components/escenario/song-editor';
import { SongImportDialog } from '@/components/escenario/song-import';
import { SongSheet, StageToolbar } from '@/components/escenario/stage-view';
import { ConfirmDialog, Dialog } from '@/components/dialog';
import { ActionMenu } from '@/components/menu';
import { Badge, Button, ButtonLink, Card, EmptyState, ErrorState, Field, Input, Loading, PageHeader, Tabs } from '@/components/ui';
import { api } from '@/lib/api';
import { formatBytes, qk, slideUrl, type Appearance, type Media, type ServiceSummary, type Song, type SongSummary } from '@/lib/escenario/api';
import { useStageSettings } from '@/lib/escenario/hooks';
import { dayLabel } from '@/lib/format';
import { useAction } from '@/lib/hooks';
import { can } from '@/lib/permissions';
import { useSession } from '@/lib/session';

type Tab = 'services' | 'songs' | 'videos' | 'decks' | 'look';

export default function EscenarioPage() {
  const { me } = useSession();
  const manager = can.worshipManage(me);
  const [tab, setTab] = useState<Tab>('services');
  const tabs: { value: Tab; label: string }[] = [
    { value: 'services', label: 'Servicios' },
    { value: 'songs', label: 'Canciones' },
    ...(manager
      ? [
          { value: 'videos' as const, label: 'Videos' },
          { value: 'decks' as const, label: 'Presentaciones' },
          { value: 'look' as const, label: 'Fondo y logo' },
        ]
      : []),
  ];
  return (
    <>
      <PageHeader title="Escenario" description="Letras para proyectar, acordes para los músicos, videos y diapositivas para el culto." />
      <div className="mb-4">
        <Tabs value={tab} onChange={setTab} items={tabs} />
      </div>
      {tab === 'services' && <Services manager={manager} />}
      {tab === 'songs' && <Songs manager={manager} />}
      {tab === 'videos' && manager && <Videos />}
      {tab === 'decks' && manager && <Presentations />}
      {tab === 'look' && manager && <Look />}
    </>
  );
}

// Servicios

function Services({ manager }: { manager: boolean }) {
  const router = useRouter();
  const { me } = useSession();
  const operator = can.worshipOperate(me);
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<ServiceSummary | null>(null);
  // Se actualiza solo para mostrar qué culto está en vivo.
  const { data, isLoading, error, refetch } = useQuery({ queryKey: qk.services, queryFn: () => api<ServiceSummary[]>('/worship/services'), refetchInterval: 30_000 });
  const create = useAction((body: { name: string; date: string | null }) => api<{ id: string }>('/worship/services', { method: 'POST', body }), {
    invalidate: [qk.services],
    onSuccess: (s) => router.push(`/app/escenario/${s.id}`),
  });
  const duplicate = useAction((id: string) => api<{ id: string }>(`/worship/services/${id}/duplicate`, { method: 'POST' }), { invalidate: [qk.services], success: 'Servicio duplicado' });
  const remove = useAction((id: string) => api(`/worship/services/${id}`, { method: 'DELETE' }), { invalidate: [qk.services], success: 'Servicio eliminado', onSuccess: () => setDeleting(null) });

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const date = String(form.get('date') ?? '');
    create.mutate({ name: String(form.get('name') ?? '').trim(), date: date ? `${date}T00:00:00.000Z` : null });
  };

  if (isLoading) return <Loading />;
  if (error || !data) return <ErrorState error={error} onRetry={refetch} />;

  return (
    <>
      {manager && (
        <div className="mb-4 flex justify-end">
          <Button onClick={() => setCreating(true)}>
            <Plus className="size-4" />
            Nuevo servicio
          </Button>
        </div>
      )}
      {!data.length ? (
        <Card>
          <EmptyState
            icon={<ListMusic className="size-6" />}
            title="Todavía no hay servicios"
            description={manager ? 'Crea un servicio y arma el orden de canciones y videos del culto.' : 'Cuando el equipo prepare un culto, aparecerá aquí.'}
            action={manager && <Button onClick={() => setCreating(true)}>Nuevo servicio</Button>}
          />
        </Card>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {data.map((s) => (
            <Card key={s.id} className="flex flex-col p-4">
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <p className="font-display flex items-center gap-2 font-semibold">
                    <span className="truncate">{s.name}</span>
                    {s.live && (
                      <Badge tone="danger" className="shrink-0">
                        <span className="size-1.5 animate-pulse rounded-full bg-danger" />
                        En vivo
                      </Badge>
                    )}
                  </p>
                  <p className="mt-0.5 text-xs text-muted">
                    {s.date ? dayLabel(s.date, 'long') : 'Sin fecha'} · {s.itemCount === 1 ? '1 elemento' : `${s.itemCount} elementos`}
                  </p>
                </div>
                {manager && (
                  <ActionMenu
                    items={[
                      { label: 'Copiar enlace para músicos', icon: Link2, onClick: () => copyStageLink(s.id) },
                      { label: 'Duplicar', icon: Copy, onClick: () => duplicate.mutate(s.id) },
                      { label: 'Eliminar', icon: Trash2, danger: true, onClick: () => setDeleting(s) },
                    ]}
                  />
                )}
              </div>
              <div className="mt-4 flex flex-wrap gap-2">
                <ButtonLink href={`/app/escenario/${s.id}`} size="sm">
                  {operator ? <MonitorPlay className="size-4" /> : <Music2 className="size-4" />}
                  {operator ? 'Abrir' : 'Abrir vista de músicos'}
                </ButtonLink>
              </div>
            </Card>
          ))}
        </div>
      )}

      <Dialog
        open={creating}
        onClose={() => setCreating(false)}
        title="Nuevo servicio"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCreating(false)}>
              Cancelar
            </Button>
            <Button type="submit" form="new-service" loading={create.isPending}>
              Crear
            </Button>
          </>
        }
      >
        <form id="new-service" onSubmit={submit} className="space-y-3">
          <Field label="Nombre">
            <Input name="name" required maxLength={120} placeholder="Culto del domingo" autoFocus />
          </Field>
          <Field label="Fecha (opcional)">
            <Input name="date" type="date" />
          </Field>
        </form>
      </Dialog>

      <ConfirmDialog
        open={!!deleting}
        onClose={() => setDeleting(null)}
        onConfirm={() => deleting && remove.mutate(deleting.id)}
        title="Eliminar servicio"
        message={`Se elimina "${deleting?.name}". Las canciones y los videos siguen en la biblioteca.`}
        confirmLabel="Eliminar"
        danger
        loading={remove.isPending}
      />
    </>
  );
}

// Canciones

function Songs({ manager }: { manager: boolean }) {
  const [q, setQ] = useState('');
  const [importing, setImporting] = useState(false);
  const [editing, setEditing] = useState<Song | 'new' | null>(null);
  const [viewing, setViewing] = useState<string | null>(null);
  const qc = useQueryClient();
  const { data, isLoading, error, refetch } = useQuery({ queryKey: qk.songs(q.trim()), queryFn: () => api<SongSummary[]>('/worship/songs', { query: { q: q.trim() } }), placeholderData: (prev) => prev });
  const titles = (data ?? []).map((s) => s.title);

  const openEditor = async (id: string) => {
    setViewing(null);
    setEditing(await qc.fetchQuery(songQuery(id)));
  };

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="relative min-w-56 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-subtle" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar por título, autor o letra" className="pl-9" aria-label="Buscar canciones" />
        </div>
        {manager && (
          <>
            <Button variant="secondary" onClick={() => setImporting(true)}>
              <FileUp className="size-4" />
              Importar canciones
            </Button>
            <Button onClick={() => setEditing('new')}>
              <Plus className="size-4" />
              Nueva canción
            </Button>
          </>
        )}
      </div>

      {isLoading ? (
        <Loading />
      ) : error || !data ? (
        <ErrorState error={error} onRetry={refetch} />
      ) : !data.length ? (
        <Card>
          <EmptyState
            icon={<Music2 className="size-6" />}
            title={q ? 'No hay canciones que coincidan' : 'Todavía no hay canciones'}
            description={
              q ? undefined : manager ? 'Importa tus letras con acordes (texto, ChordPro, OpenSong, Word o PDF) o escribe una nueva.' : 'Cuando el equipo cargue canciones, las verás aquí con sus acordes.'
            }
            action={
              !q &&
              manager && (
                <Button onClick={() => setImporting(true)}>
                  <FileUp className="size-4" />
                  Importar canciones
                </Button>
              )
            }
          />
        </Card>
      ) : (
        <Card className="divide-y divide-border">
          {data.map((s) => (
            <div key={s.id} className="flex items-center gap-3 px-4 py-3">
              <button className="min-w-0 flex-1 text-left" onClick={() => setViewing(s.id)}>
                <p className="truncate font-medium">
                  {s.title}
                  {s.author && <span className="font-normal text-muted"> · {s.author}</span>}
                </p>
                <p className="truncate text-sm text-muted">{s.firstLine || 'Sin letra'}</p>
              </button>
              {s.hasTrack && (
                <Badge tone="accent" title="Tiene pista de audio">
                  ♪ Pista
                </Badge>
              )}
              <Badge>Tono {s.key}</Badge>
              {manager && (
                <Button size="sm" variant="ghost" onClick={() => openEditor(s.id)} aria-label={`Editar ${s.title}`}>
                  <Pencil className="size-4" />
                </Button>
              )}
            </div>
          ))}
        </Card>
      )}

      {manager && <SongImportDialog open={importing} onClose={() => setImporting(false)} mode="library" existingTitles={titles} />}

      <Dialog open={!!editing} onClose={() => setEditing(null)} title={editing === 'new' ? 'Nueva canción' : 'Editar canción'} size="lg">
        {editing && (
          <SongEditor
            key={editing === 'new' ? 'new' : editing.id}
            song={editing === 'new' ? null : editing}
            existingTitles={titles}
            onSaved={() => setEditing(null)}
            onCancel={() => setEditing(null)}
            onDeleted={() => setEditing(null)}
          />
        )}
      </Dialog>

      <SongViewer id={viewing} onClose={() => setViewing(null)} onEdit={manager ? openEditor : undefined} />
    </>
  );
}

/** Cancionero: la canción completa con acordes, en la vista y el tono que prefiera cada músico. */
function SongViewer({ id, onClose, onEdit }: { id: string | null; onClose: () => void; onEdit?: (id: string) => void }) {
  const settings = useStageSettings();
  const { data: song, isLoading } = useQuery({ ...songQuery(id ?? ''), enabled: !!id });
  return (
    <Dialog open={!!id} onClose={onClose} title={song?.title ?? 'Canción'} description={song ? [song.author, `Tono original ${song.key}`].filter(Boolean).join(' · ') : undefined} size="lg">
      {isLoading || !song ? (
        <Loading />
      ) : (
        <>
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <StageToolbar settings={settings} songId={song.id} songKey={song.key} />
            {onEdit && (
              <Button size="sm" variant="secondary" className="ml-auto" onClick={() => onEdit(song.id)}>
                <Pencil className="size-4" />
                Editar
              </Button>
            )}
          </div>
          <SongSheet text={song.text} songKey={song.key} songId={song.id} settings={settings} />
        </>
      )}
    </Dialog>
  );
}

// Videos

function Videos() {
  const qc = useQueryClient();
  const [deleting, setDeleting] = useState<Media | null>(null);
  const { data, isLoading, error, refetch } = useQuery({ queryKey: qk.media('SERVICE_VIDEO'), queryFn: () => api<Media[]>('/worship/media', { query: { purpose: 'SERVICE_VIDEO' } }) });
  const remove = useAction((id: string) => api(`/worship/media/${id}`, { method: 'DELETE' }), {
    invalidate: [qk.media('SERVICE_VIDEO'), ['worship', 'bundle'], qk.services],
    success: 'Video eliminado',
    onSuccess: () => setDeleting(null),
  });
  if (isLoading) return <Loading />;
  if (error || !data) return <ErrorState error={error} onRetry={refetch} />;
  return (
    <>
      <div className="mb-4 flex items-center justify-between gap-2">
        <p className="text-sm text-muted">Videos para proyectar a pantalla completa durante el culto. MP4 o WebM, hasta 500 MB.</p>
        <VideoUploadButton label="Importar video" onUploaded={() => qc.invalidateQueries({ queryKey: qk.media('SERVICE_VIDEO') })} />
      </div>
      {!data.length ? (
        <Card>
          <EmptyState icon={<Video className="size-6" />} title="Todavía no hay videos" description="Importa anuncios, videos de bienvenida o lo que quieras proyectar." />
        </Card>
      ) : (
        <Card className="divide-y divide-border">
          {data.map((m) => (
            <div key={m.id} className="flex items-center gap-3 px-4 py-3">
              <Video className="size-4 shrink-0 text-accent-ink" />
              <span className="min-w-0 flex-1 truncate">{m.name}</span>
              <span className="text-xs text-muted">{formatBytes(m.size)}</span>
              <Button size="sm" variant="ghost" onClick={() => setDeleting(m)} aria-label={`Eliminar ${m.name}`}>
                <Trash2 className="size-4" />
              </Button>
            </div>
          ))}
        </Card>
      )}
      <ConfirmDialog
        open={!!deleting}
        onClose={() => setDeleting(null)}
        onConfirm={() => deleting && remove.mutate(deleting.id)}
        title="Eliminar video"
        message={`Se elimina "${deleting?.name}" y se quita de los servicios donde estaba.`}
        confirmLabel="Eliminar"
        danger
        loading={remove.isPending}
      />
    </>
  );
}

// Presentaciones

function Presentations() {
  const qc = useQueryClient();
  const [deleting, setDeleting] = useState<Media | null>(null);
  const [viewing, setViewing] = useState<Media | null>(null);
  const [slide, setSlide] = useState(0);
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: qk.media('PRESENTATION'),
    queryFn: () => api<Media[]>('/worship/media', { query: { purpose: 'PRESENTATION' } }),
    // Mientras alguna se convierte, la lista se actualiza sola.
    refetchInterval: (q) => (q.state.data?.some((m) => m.status === 'PROCESSING') ? 3000 : false),
  });
  const inv = { invalidate: [qk.media('PRESENTATION'), ['worship', 'bundle'], qk.services] };
  const remove = useAction((id: string) => api(`/worship/media/${id}`, { method: 'DELETE' }), { ...inv, success: 'Presentación eliminada', onSuccess: () => setDeleting(null) });
  const retry = useAction((id: string) => api(`/worship/media/${id}/retry`, { method: 'POST' }), inv);
  if (isLoading) return <Loading />;
  if (error || !data) return <ErrorState error={error} onRetry={refetch} />;
  return (
    <>
      <div className="mb-4 flex items-center justify-between gap-2">
        <p className="text-sm text-muted">Diapositivas de sermones y estudios. PowerPoint (.pptx o .ppt), Impress (.odp) o PDF, hasta 200 MB. Kahal convierte cada diapositiva en imagen.</p>
        <PresentationUploadButton label="Importar presentación" onUploaded={() => qc.invalidateQueries({ queryKey: qk.media('PRESENTATION') })} />
      </div>
      {!data.length ? (
        <Card>
          <EmptyState icon={<Presentation className="size-6" />} title="Todavía no hay presentaciones" description="Sube las diapositivas del sermón y agrégalas al servicio desde Preparar." />
        </Card>
      ) : (
        <Card className="divide-y divide-border">
          {data.map((m) => (
            <div key={m.id} className="flex items-center gap-3 px-4 py-3">
              <Presentation className="size-4 shrink-0 text-accent-ink" />
              <button
                className="min-w-0 flex-1 truncate text-left disabled:cursor-default"
                disabled={m.status !== 'READY'}
                onClick={() => {
                  setSlide(0);
                  setViewing(m);
                }}
              >
                {m.name}
              </button>
              <DeckStatus media={m} />
              {m.status === 'FAILED' && (
                <Button size="sm" variant="ghost" onClick={() => retry.mutate(m.id)} title={m.error ?? undefined}>
                  <RotateCcw className="size-4" />
                  Reintentar
                </Button>
              )}
              <Button size="sm" variant="ghost" onClick={() => setDeleting(m)} aria-label={`Eliminar ${m.name}`}>
                <Trash2 className="size-4" />
              </Button>
            </div>
          ))}
        </Card>
      )}
      <Dialog open={!!viewing} onClose={() => setViewing(null)} title={viewing?.name ?? ''} description={viewing?.pageCount ? `${viewing.pageCount} diapositivas` : undefined} size="lg">
        {viewing?.pageCount && (
          <>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={slideUrl(viewing.id, slide)} alt={`Diapositiva ${slide + 1}`} className="aspect-video w-full rounded-xl bg-black object-contain" />
            <SlideStrip mediaId={viewing.id} count={viewing.pageCount} current={slide} onSelect={setSlide} />
          </>
        )}
      </Dialog>
      <ConfirmDialog
        open={!!deleting}
        onClose={() => setDeleting(null)}
        onConfirm={() => deleting && remove.mutate(deleting.id)}
        title="Eliminar presentación"
        message={`Se elimina "${deleting?.name}" y se quita de los servicios donde estaba.`}
        confirmLabel="Eliminar"
        danger
        loading={remove.isPending}
      />
    </>
  );
}

// Fondo y logo

function Look() {
  const { data, isLoading, error, refetch } = useQuery({ queryKey: qk.appearance, queryFn: () => api<Appearance>('/worship/appearance') });
  if (isLoading) return <Loading />;
  if (error || !data) return <ErrorState error={error} onRetry={refetch} />;
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <Card className="p-5">
        <AppearancePanel appearance={data} />
      </Card>
      <div className="space-y-3 lg:sticky lg:top-28 lg:self-start">
        <ProjectionSurface appearance={data} proj={{ kind: 'logo' }} className="aspect-video w-full" />
        <ProjectionSurface
          appearance={data}
          proj={{ kind: 'lyrics', section: { label: 'Coro', type: 'chorus', ab: 'C', i: 0, lines: ['Fiel eres, Señor', 'tu amor no cambiará'] } }}
          className="aspect-video w-full"
        />
        <p className="text-center text-xs text-muted">El fondo es el mismo para todas las canciones.</p>
      </div>
    </div>
  );
}
