'use client';

import { Maximize } from 'lucide-react';
import { use, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ProjectionSurface, type VideoSource } from '@/components/escenario/projection-surface';
import { ErrorState, Loading } from '@/components/ui';
import { HEARTBEAT_MS, openChannel, type ControlMessage, type ProjectorMessage } from '@/lib/escenario/channel';
import { toLiveItems, useBundle, useLiveFeed, useWakeLock } from '@/lib/escenario/hooks';
import { clampState, INITIAL_STATE, projState, type LiveState } from '@/lib/escenario/live';

/** Sin noticias del control por este canal durante este tiempo, se usa el estado que llega por internet. */
const LOCAL_TIMEOUT_MS = 4000;

/**
 * Ventana del proyector. Recibe el estado del control del mismo navegador (BroadcastChannel) y le devuelve el avance
 * del video. Si se abre en otro equipo, sigue el estado por internet como la vista de músicos.
 */
export default function ProjectorPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [local, setLocal] = useState<{ state: LiveState; rev: string; at: number; videoTime?: number } | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const channel = useRef<BroadcastChannel | null>(null);
  const video = useRef<HTMLVideoElement | null>(null);
  const pendingSeek = useRef<number | null>(null);
  const localActive = !!local && now - local.at < LOCAL_TIMEOUT_MS;
  const feed = useLiveFeed(id, !localActive);
  useWakeLock();

  useEffect(() => {
    const ch = openChannel(id);
    channel.current = ch;
    if (!ch) return;
    ch.onmessage = (e: MessageEvent<ControlMessage>) => {
      const msg = e.data;
      if (msg.type === 'snapshot') {
        setLocal((prev) => {
          // Al conectarse a mitad de un video, retoma desde donde iba en el control.
          if (!prev && msg.state.videoPlaying && msg.videoTime) pendingSeek.current = msg.videoTime;
          return { state: msg.state, rev: msg.rev, at: Date.now(), videoTime: msg.videoTime };
        });
      } else if (msg.type === 'seek' && video.current) video.current.currentTime = msg.time;
    };
    ch.postMessage({ type: 'hello' } satisfies ProjectorMessage);
    const timer = setInterval(() => {
      ch.postMessage({ type: 'heartbeat' } satisfies ProjectorMessage);
      setNow(Date.now());
    }, HEARTBEAT_MS);
    return () => {
      clearInterval(timer);
      ch.close();
    };
  }, [id]);

  const snapshot = localActive ? local : feed.snapshot;
  const { data: bundle, error, refetch } = useBundle(id);
  // Si el servicio cambió en el control, se vuelve a pedir.
  useEffect(() => {
    if (snapshot && bundle && snapshot.rev !== bundle.rev) void refetch();
  }, [snapshot?.rev, bundle?.rev]); // eslint-disable-line react-hooks/exhaustive-deps

  const items = useMemo(() => toLiveItems(bundle?.service.items ?? []), [bundle]);
  const state = clampState(items, snapshot?.state ?? INITIAL_STATE);
  const proj = projState(items, state);
  const source = bundle?.service.items[state.itemIndex];

  const post = useCallback((msg: ProjectorMessage) => channel.current?.postMessage(msg), []);
  const lastProgress = useRef(0);
  const videoSource: VideoSource | null =
    source?.kind === 'video'
      ? {
          src: source.media.url,
          role: 'master',
          paused: state.videoPaused,
          ref: (el: HTMLVideoElement | null) => {
            video.current = el;
            if (el && pendingSeek.current) {
              el.currentTime = pendingSeek.current;
              pendingSeek.current = null;
            }
          },
          onProgress: (time, duration) => {
            // Cuatro avisos por segundo alcanzan para la barra del control.
            if (Date.now() - lastProgress.current < 250) return;
            lastProgress.current = Date.now();
            post({ type: 'video-progress', time, duration: Number.isFinite(duration) ? duration : 0 });
          },
          onEnded: () => post({ type: 'video-ended' }),
          onError: () => post({ type: 'video-error' }),
        }
      : null;

  const [fullscreen, setFullscreen] = useState(false);
  useEffect(() => {
    const onChange = () => setFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  if (error) return <ErrorState error={error} onRetry={() => refetch()} />;
  if (!bundle) return <Loading />;

  return (
    <div className="fixed inset-0 bg-black" onDoubleClick={() => toggleFullscreen()} style={{ cursor: fullscreen ? 'none' : undefined }}>
      <ProjectionSurface appearance={bundle.appearance} proj={proj} video={videoSource} rounded={false} className="h-full w-full" />
      {!fullscreen && (
        <div className="absolute inset-x-0 bottom-0 flex flex-wrap items-center justify-center gap-3 bg-gradient-to-t from-black/80 to-transparent p-4 text-sm text-white/80">
          <button onClick={() => void projectorFullscreen()} className="inline-flex items-center gap-2 rounded-xl bg-white/15 px-4 py-2 font-medium text-white backdrop-blur hover:bg-white/25">
            <Maximize className="size-4" />
            Pantalla completa
          </button>
          <span>{localActive ? 'Conectada al control' : feed.connected ? 'Siguiendo el culto por internet' : 'Esperando al control…'}</span>
          <span className="hidden text-white/50 sm:inline">Lleva esta ventana al proyector y pulsa Pantalla completa (o doble clic).</span>
        </div>
      )}
    </div>
  );
}

function toggleFullscreen() {
  if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
  else void document.documentElement.requestFullscreen().catch(() => {});
}

/**
 * Pantalla completa en el segundo monitor si el navegador permite elegirlo (Chrome y Edge, con permiso).
 * Si no, en la pantalla donde esté la ventana.
 */
async function projectorFullscreen() {
  const w = window as Window & { getScreenDetails?: () => Promise<{ screens: (ScreenDetailed & { isPrimary: boolean })[]; currentScreen: ScreenDetailed }> };
  try {
    if (w.getScreenDetails) {
      const details = await w.getScreenDetails();
      const target = details.screens.find((s) => !s.isPrimary) ?? details.currentScreen;
      await document.documentElement.requestFullscreen({ screen: target } as FullscreenOptions);
      return;
    }
  } catch {
    /* sin permiso: pantalla actual */
  }
  await document.documentElement.requestFullscreen().catch(() => {});
}

interface ScreenDetailed extends Screen {
  label?: string;
}
