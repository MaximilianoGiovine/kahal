'use client';

import clsx from 'clsx';
import { ChevronLeft, ExternalLink, Link2, MonitorUp, Pause, Play, Send, Wifi, WifiOff } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { Badge, Button, Card, Input } from '@/components/ui';
import { clock, type Bundle } from '@/lib/escenario/api';
import { SectionCards } from './section-cards';
import { SlideStrip } from './slide-strip';
import { SongFinder } from './song-finder';
import { HEARTBEAT_TIMEOUT_MS, openChannel, type ControlMessage, type ProjectorMessage } from '@/lib/escenario/channel';
import { useLiveHotkeys, useStageSettings, type LiveControl } from '@/lib/escenario/hooks';
import { canBlank, canPrev, itemIcon, MESSAGE_MAX, nextLabel, projState, type LiveEvent, type LiveItem, type LiveState } from '@/lib/escenario/live';
import { otherScreen, screenDetails, screenFeatures, screensPermission } from '@/lib/escenario/screens';
import { ProjectionSurface, type VideoSource } from './projection-surface';
import { StageToolbar, StageView } from './stage-view';

const QUICK_MESSAGES = ['Repetir coro', 'Subir medio tono', 'Más suave', 'Final'];

export const stagePath = (serviceId: string) => `/escenario/${serviceId}`;
export const projectorPath = (serviceId: string) => `/escenario/${serviceId}/proyeccion`;

const WINDOWED = 'popup,width=1280,height=720';

/**
 * Abre la ventana del proyector. En Chrome y Edge, con permiso para administrar ventanas, se abre en la otra pantalla
 * (el proyector) y en pantalla completa. La primera vez el navegador pide el permiso: la ventana se lleva a la otra
 * pantalla al aceptarlo y queda a un clic de la pantalla completa; desde la vez siguiente se abre sola.
 */
export async function openProjector(serviceId: string) {
  const url = projectorPath(serviceId);
  const name = `kahal-proyeccion-${serviceId}`;
  const blocked = () => toast.error('El navegador bloqueó la ventana. Permite las ventanas emergentes para Kahal.');
  const noSecond = () => toast.message('No se detectó una segunda pantalla', { description: 'Conecta el proyector y elige "Extender" en la configuración de pantallas del equipo.' });

  const permission = await screensPermission();
  if (permission === 'granted') {
    const details = await screenDetails();
    const target = details && otherScreen(details);
    // `fullscreen` abre la ventana ya en pantalla completa donde el navegador lo admite; si no, la ignora.
    const win = window.open(url, name, target ? `popup,fullscreen,${screenFeatures(target)}` : WINDOWED);
    if (!win) return blocked();
    win.focus();
    if (!target) noSecond();
    return;
  }

  const win = window.open(url, name, WINDOWED);
  if (!win) return blocked();
  win.focus();
  if (permission !== 'prompt') return;
  // Primera vez: se pide el permiso y, si se da, la ventana pasa a la otra pantalla.
  const details = await screenDetails();
  if (!details) return;
  const target = otherScreen(details);
  if (!target) return noSecond();
  try {
    win.moveTo(target.availLeft, target.availTop);
    win.resizeTo(target.availWidth, target.availHeight);
    toast.success('Proyección en la segunda pantalla', { description: 'Haz clic en ella para la pantalla completa. Desde la próxima vez se abre sola.' });
  } catch {
    /* la ventana se cerró mientras tanto */
  }
}

export async function copyStageLink(serviceId: string) {
  const url = `${window.location.origin}${stagePath(serviceId)}`;
  try {
    await navigator.clipboard.writeText(url);
    toast.success('Enlace copiado: compártelo con los músicos');
  } catch {
    toast.message(url);
  }
}

interface Progress {
  time: number;
  duration: number;
}

/**
 * Enlace con la ventana de proyección del mismo navegador. Si no hay ninguna abierta, el video se reproduce
 * en la vista previa del control (por ejemplo, con la pantalla duplicada en el proyector).
 */
function useProjectorLink(serviceId: string, state: LiveState, rev: string, dispatch: (e: LiveEvent) => void) {
  const channel = useRef<BroadcastChannel | null>(null);
  const [lastBeat, setLastBeat] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [progress, setProgress] = useState<Progress>({ time: 0, duration: 0 });
  const snapshot = useRef<ControlMessage>({ type: 'snapshot', state, rev });
  snapshot.current = { type: 'snapshot', state, rev, videoTime: progress.time };

  useEffect(() => {
    const ch = openChannel(serviceId);
    channel.current = ch;
    if (!ch) return;
    ch.onmessage = (e: MessageEvent<ProjectorMessage>) => {
      const msg = e.data;
      if (msg.type === 'hello') {
        setLastBeat(Date.now());
        ch.postMessage(snapshot.current);
      } else if (msg.type === 'heartbeat') setLastBeat(Date.now());
      else if (msg.type === 'video-progress') setProgress({ time: msg.time, duration: msg.duration });
      else if (msg.type === 'video-ended') dispatch({ type: 'VIDEO_ENDED' });
      else if (msg.type === 'video-error') dispatch({ type: 'VIDEO_ERROR' });
    };
    // Latido del control: si la proyección se abrió antes, igual recibe el estado.
    const timer = setInterval(() => {
      setNow(Date.now());
      ch.postMessage(snapshot.current);
    }, 1000);
    return () => {
      clearInterval(timer);
      ch.close();
      channel.current = null;
    };
  }, [serviceId, dispatch]);

  useEffect(() => {
    channel.current?.postMessage({ type: 'snapshot', state, rev } satisfies ControlMessage);
  }, [state, rev]);

  const connected = now - lastBeat < HEARTBEAT_TIMEOUT_MS;
  const seek = useCallback((time: number) => channel.current?.postMessage({ type: 'seek', time } satisfies ControlMessage), []);
  return { connected, progress, setProgress, seek };
}

export function LiveView({
  serviceId,
  bundle,
  items,
  live,
  manager,
  focus,
}: {
  serviceId: string;
  bundle: Bundle;
  items: LiveItem[];
  live: LiveControl;
  /** Puede agregar canciones al servicio; si no, el buscador solo salta a las que ya están. */
  manager: boolean;
  /** Pantalla completa: sin el menú ni la barra inferior de la app. */
  focus: boolean;
}) {
  const { state, dispatch, online, mediaHere, takeMedia, teamMessages, remoteScreen } = live;
  const settings = useStageSettings();
  const projector = useProjectorLink(serviceId, state, bundle.rev, dispatch);
  const localVideo = useRef<HTMLVideoElement | null>(null);
  const [trackError, setTrackError] = useState(false);
  useLiveHotkeys(dispatch);

  const item = items[state.itemIndex];
  const source = bundle.service.items[state.itemIndex];
  const proj = projState(items, state);
  const next = nextLabel(items, state);
  const section = item?.kind === 'song' ? item.sections[state.sectionIndex] : undefined;
  const song = source?.kind === 'song' ? source.song : null;

  // Video: se reproduce en la ventana de proyección, esté en este equipo o en otro. Si no hay ninguna, en la vista previa
  // del control que lo inició: en los demás solo se indica, para que no suene en todos a la vez.
  const mirrored = remoteScreen || !mediaHere;
  const video: VideoSource | null =
    source?.kind === 'video'
      ? projector.connected
        ? { src: source.media.url, role: 'mirror', time: projector.progress.time, duration: projector.progress.duration }
        : mirrored
          ? { src: source.media.url, role: 'mirror' }
          : {
            src: source.media.url,
            role: 'master',
            paused: state.videoPaused,
            ref: localVideo,
            onProgress: (time, duration) => projector.setProgress({ time, duration }),
            onEnded: () => dispatch({ type: 'VIDEO_ENDED' }),
            onError: () => dispatch({ type: 'VIDEO_ERROR' }),
          }
      : null;

  useEffect(() => {
    if (!state.videoPlaying) projector.setProgress({ time: 0, duration: 0 });
  }, [state.videoPlaying, state.itemIndex]); // eslint-disable-line react-hooks/exhaustive-deps

  const seek = (time: number) => {
    if (projector.connected) projector.seek(time);
    else if (localVideo.current) localVideo.current.currentTime = time;
    projector.setProgress((p) => ({ ...p, time }));
  };

  useEffect(() => setTrackError(false), [state.itemIndex]);

  const statusLabel = { lyrics: '● En pantalla: letra', video: '● En pantalla: video', slide: '● En pantalla: diapositiva', logo: 'En pantalla: logo' }[proj.kind];

  return (
    // Las columnas dependen del lugar disponible, no de la ventana: el menú de la app puede estar o no.
    <div className="grid gap-3 @3xl:grid-cols-[minmax(11rem,13rem)_minmax(0,1fr)] @3xl:gap-4 @6xl:grid-cols-[minmax(12rem,15rem)_minmax(0,1.5fr)_minmax(0,1fr)]">
      <SongFinder serviceId={serviceId} bundle={bundle} items={items} currentIndex={state.itemIndex} dispatch={dispatch} manager={manager} className="col-span-full" />

      {/* Proyección: primero en pantallas estrechas */}
      <Card className="order-1 min-w-0 self-start p-3 @3xl:order-2 @3xl:p-4">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <h2 className="font-display mr-auto font-semibold">Proyección</h2>
          <Badge tone={proj.kind === 'logo' ? 'neutral' : 'accent'}>{statusLabel}</Badge>
          <Button size="sm" variant="secondary" onClick={() => void openProjector(serviceId)} title="Abre la ventana para el proyector">
            <MonitorUp className="size-4" />
            {projector.connected ? 'Proyector conectado' : remoteScreen ? 'Proyectando en otro equipo' : 'Abrir proyección'}
          </Button>
        </div>

        {/* El ancho se limita por el alto de la pantalla: en una notebook quedan a la vista las partes y los botones. */}
        <ProjectionSurface appearance={bundle.appearance} proj={proj} video={video} className="mx-auto aspect-video w-full max-w-[max(18rem,68dvh)] [@media(max-height:820px)]:max-w-[max(16rem,48dvh)]" />

        {item?.kind === 'song' && item.sections.length > 0 && (
          <SectionCards key={item.id} sections={item.sections} current={state.sectionIndex} onSelect={(index) => dispatch({ type: 'GOTO_SECTION', index })} />
        )}

        {item?.kind === 'slides' && item.count > 0 && (
          <SlideStrip mediaId={item.mediaId} count={item.count} current={state.sectionIndex} onSelect={(index) => dispatch({ type: 'GOTO_SECTION', index })} />
        )}
        {source?.kind === 'slides' && source.media.status === 'PROCESSING' && <Note>La presentación se está convirtiendo en imágenes. Aparece sola en cuanto esté lista; mientras tanto se ve el logo.</Note>}
        {source?.kind === 'slides' && source.media.status === 'FAILED' && <Note tone="danger">{source.media.error ?? 'No se pudo convertir la presentación.'} Revísala en Preparar.</Note>}

        {section?.type === 'intro' && <Note>Intro: los músicos ven los acordes y la congregación solo el logo. Al pasar a la siguiente parte, sale la letra.</Note>}
        {item?.kind === 'video' && !state.videoPlaying && !state.videoError && <Note>Video listo. Se proyecta cuando pulses el botón grande.</Note>}
        {state.videoError && item?.kind === 'video' && <Note tone="danger">Este video no se puede reproducir. Prueba con MP4 o WebM.</Note>}
        {trackError && <Note tone="danger">No se pudo reproducir la pista. Prueba con MP3 o WAV.</Note>}

        {state.videoPlaying && !projector.connected && !remoteScreen && !mediaHere && (
          <div className="mt-3 flex flex-wrap items-center gap-2 text-sm text-muted">
            <span className="mr-auto">El video se inició en otro control.</span>
            <Button size="sm" variant="secondary" onClick={takeMedia}>
              Reproducir aquí
            </Button>
          </div>
        )}
        {state.videoPlaying && (
          <div className="mt-3 flex items-center gap-3 rounded-xl border border-border bg-surface-2 px-3 py-2">
            <Button size="sm" variant="secondary" onClick={() => dispatch({ type: 'VIDEO_PAUSE_TOGGLE' })}>
              {state.videoPaused ? <Play className="size-4" /> : <Pause className="size-4" />}
              {state.videoPaused ? 'Reanudar' : 'Pausa'}
            </Button>
            {(projector.connected || !mirrored) && (
              <>
                <input
                  type="range"
                  min={0}
                  max={projector.progress.duration || 0}
                  step={0.5}
                  value={Math.min(projector.progress.time, projector.progress.duration || 0)}
                  onChange={(e) => seek(Number(e.target.value))}
                  className="h-1.5 flex-1 accent-[var(--accent)]"
                  aria-label="Posición del video"
                />
                <span className="tabular text-xs text-muted">
                  {clock(projector.progress.time)} / {clock(projector.progress.duration)}
                </span>
              </>
            )}
          </div>
        )}

        {/* Siempre a la vista, aunque la canción sea larga o la pantalla baja. */}
        <div className={clsx('glass-strong sticky z-10 mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-2 rounded-2xl p-2', focus ? 'bottom-1' : 'bottom-24 lg:bottom-3')}>
          <Button variant="secondary" className="h-12 @3xl:h-14" onClick={() => dispatch({ type: 'PREV' })} disabled={!canPrev(items, state)}>
            <ChevronLeft className="size-4" />
            Anterior
          </Button>
          <Button className="h-12 truncate text-base @3xl:h-14" onClick={() => dispatch({ type: 'NEXT' })} disabled={next.disabled}>
            <span className="truncate">{next.label}</span>
          </Button>
        </div>
        <div className="mt-2 flex flex-wrap gap-2">
          <Button variant="secondary" className="flex-1" onClick={() => dispatch({ type: 'TOGGLE_BLANK' })} disabled={!canBlank(items, state)}>
            {state.blank ? 'Mostrar letra (B)' : 'Pantalla en blanco (B)'}
          </Button>
          {item?.kind === 'song' && song?.track && (
            <Button variant="secondary" className="flex-1" onClick={() => dispatch({ type: 'TRACK_PLAY_PAUSE' })}>
              {state.trackPlaying ? '❚❚ Pausar pista' : '♪ Reproducir pista'}
            </Button>
          )}
        </div>
        {state.trackPlaying && !mediaHere && <Note>La pista suena en el control que la inició. Para escucharla aquí, páusala y vuelve a reproducirla.</Note>}
        {song?.track && (
          <TrackPlayer
            key={`${state.itemIndex}:${song.track.id}`}
            src={song.track.url}
            playing={state.trackPlaying && mediaHere}
            onEnded={() => dispatch({ type: 'TRACK_PLAY_PAUSE' })}
            onError={() => {
              setTrackError(true);
              dispatch({ type: 'TRACK_ERROR' });
            }}
          />
        )}

        <StageMessages onSend={(text) => dispatch({ type: 'SEND_MESSAGE', text })} />
        <p className="mt-3 text-xs text-subtle">Atajos: → o Av Pág siguiente · ← o Re Pág anterior · B en blanco · Esc detiene el video · / busca una canción.</p>
      </Card>

      {/* Orden del servicio */}
      <Card className={clsx('order-2 flex min-w-0 flex-col self-start p-3 @3xl:sticky @3xl:order-1 @3xl:row-span-2 @6xl:row-span-1', focus ? '@3xl:top-0' : '@3xl:top-24')}>
        <h2 className="font-display px-1 pb-2 font-semibold">Orden del servicio</h2>
        <div className="max-h-64 overflow-y-auto @3xl:max-h-[calc(100dvh-12rem)]">
          <ServiceOrderList items={items} current={state.itemIndex} onSelect={(index) => dispatch({ type: 'GOTO_ITEM', index })} />
        </div>
      </Card>

      {/* Músicos */}
      <Card className={clsx('order-3 min-w-0 self-start p-3 @3xl:col-start-2 @3xl:p-4 @6xl:sticky @6xl:col-start-auto', focus ? '@6xl:top-0' : '@6xl:top-24')}>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <h2 className="font-display mr-auto font-semibold">Músicos</h2>
          <span className={clsx('inline-flex items-center gap-1 text-xs', online ? 'text-success' : 'text-warning')} title={online ? 'Sincronizado con los demás controles, el proyector y los músicos' : 'Reintentando…'}>
            {online ? <Wifi className="size-3.5" /> : <WifiOff className="size-3.5" />}
            {online ? 'Sincronizado' : 'Sin conexión'}
          </span>
          <Button size="sm" variant="ghost" onClick={() => copyStageLink(serviceId)} title="Copiar el enlace de la vista de músicos">
            <Link2 className="size-4" />
          </Button>
          <a href={stagePath(serviceId)} target="_blank" rel="noreferrer" className="rounded-lg p-1.5 text-muted hover:bg-surface-2 hover:text-fg" title="Abrir la vista de músicos">
            <ExternalLink className="size-4" />
          </a>
        </div>
        {teamMessages.length > 0 && (
          <div className="mb-3 rounded-xl border border-border bg-surface-2 px-3 py-2">
            <p className="mb-1 text-xs font-medium text-muted">Avisos del equipo</p>
            <ul className="space-y-0.5 text-sm">
              {teamMessages.map((m, i) => (
                <li key={m.id} className={clsx('flex gap-2', i > 0 && 'opacity-60')}>
                  <span className="tabular shrink-0 text-xs leading-5 text-subtle">{new Date(m.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                  <span className="min-w-0">
                    <span className="font-medium">{m.name}:</span> {m.text}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
        <StageToolbar settings={settings} songId={song?.id} songKey={song?.key} zoom={false} className="mb-3" />
        <StageView items={items} serviceItems={bundle.service.items} state={state} settings={settings} baseSize={17} layout="card" />
      </Card>
    </div>
  );
}

export function Note({ children, tone = 'info' }: { children: ReactNode; tone?: 'info' | 'danger' }) {
  return (
    <p
      className={clsx(
        'mt-3 rounded-xl border-l-4 px-3 py-2 text-sm',
        tone === 'danger' ? 'border-danger bg-danger-soft text-danger' : 'border-info bg-[color-mix(in_oklab,var(--info)_12%,transparent)] text-fg',
      )}
      role={tone === 'danger' ? 'alert' : undefined}
    >
      {children}
    </p>
  );
}

export function ServiceOrderList({ items, current, onSelect }: { items: LiveItem[]; current: number; onSelect?: (index: number) => void }) {
  const list = useRef<HTMLOListElement>(null);
  // El elemento actual siempre a la vista, moviendo solo la lista: también cuando lo cambia otro control.
  useEffect(() => {
    const box = list.current?.parentElement;
    const el = list.current?.children[current];
    if (!box || !el) return;
    const outer = box.getBoundingClientRect();
    const inner = el.getBoundingClientRect();
    if (inner.top < outer.top || inner.bottom > outer.bottom) box.scrollTo({ top: box.scrollTop + inner.top - outer.top - 8, behavior: 'smooth' });
  }, [current, items.length]);
  if (!items.length) return <p className="px-1 py-4 text-sm text-muted">El servicio está vacío. Agrega canciones o videos en Preparar.</p>;
  return (
    <ol ref={list} className="space-y-1.5">
      {items.map((item, i) => (
        <li key={item.id}>
          <button
            onClick={() => onSelect?.(i)}
            disabled={!onSelect}
            className={clsx(
              'flex w-full items-center gap-2 rounded-xl border px-2.5 py-2 text-left text-sm transition',
              i === current ? 'border-accent bg-accent-soft font-medium text-fg' : 'border-transparent hover:bg-surface-2',
              i < current && 'opacity-50',
            )}
          >
            <span className="w-4 shrink-0 text-center text-accent-ink" aria-hidden>
              {itemIcon(item)}
            </span>
            <span className="truncate">{item.title}</span>
          </button>
        </li>
      ))}
    </ol>
  );
}

function StageMessages({ onSend }: { onSend: (text: string) => void }) {
  const [text, setText] = useState('');
  const send = (value: string) => {
    if (!value.trim()) return;
    onSend(value);
    toast.success(`Aviso enviado: ${value.trim()}`, { duration: 1500 });
  };
  return (
    <div className="mt-4 border-t border-border pt-3">
      <p className="mb-2 text-xs font-medium text-muted">Avisar a los músicos</p>
      <div className="flex flex-wrap gap-1.5">
        {QUICK_MESSAGES.map((m) => (
          <button key={m} onClick={() => send(m)} className="rounded-full border border-border bg-surface-2 px-3 py-1 text-xs font-medium transition hover:bg-surface-3">
            {m}
          </button>
        ))}
      </div>
      <form
        className="mt-2 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          send(text);
          setText('');
        }}
      >
        <Input value={text} onChange={(e) => setText(e.target.value)} maxLength={MESSAGE_MAX} placeholder="Otro aviso" className="h-9" aria-label="Otro aviso" />
        <Button type="submit" size="sm" variant="secondary" className="h-9" disabled={!text.trim()} aria-label="Enviar aviso">
          <Send className="size-4" />
        </Button>
      </form>
    </div>
  );
}

/** Pista de audio de la canción. Suena en el equipo del control, sin cubrir la letra. */
function TrackPlayer({ src, playing, onEnded, onError }: { src: string; playing: boolean; onEnded: () => void; onError: () => void }) {
  const ref = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (playing) el.play().catch(onError);
    else el.pause();
  }, [playing]); // eslint-disable-line react-hooks/exhaustive-deps
  return <audio ref={ref} src={src} preload="auto" onEnded={onEnded} onError={() => playing && onError()} className="hidden" />;
}
