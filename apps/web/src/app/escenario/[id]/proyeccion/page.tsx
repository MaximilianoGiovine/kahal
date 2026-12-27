'use client';

import { Maximize } from 'lucide-react';
import { use, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ProjectionSurface, type VideoSource } from '@/components/escenario/projection-surface';
import { ErrorState, Loading } from '@/components/ui';
import { HEARTBEAT_MS, openChannel, type ControlMessage, type ProjectorMessage } from '@/lib/escenario/channel';
import { api, ApiError } from '@/lib/api';
import { SCREEN_BEAT_MS, toLiveItems, type ScreenSignal, useBundle, useLiveFeed, useSettledLive, useWakeLock } from '@/lib/escenario/hooks';
import { clampState, projState, type LiveState } from '@/lib/escenario/live';
import { otherScreen, screenDetails, screensPermission } from '@/lib/escenario/screens';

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
  const { data: latest, error, refetch } = useBundle(id);
  // Si el servicio cambió en el control, se vuelve a pedir.
  useEffect(() => {
    if (snapshot && latest && snapshot.rev !== latest.rev) void refetch();
  }, [snapshot?.rev, latest?.rev]); // eslint-disable-line react-hooks/exhaustive-deps
  const { bundle, state: liveState } = useSettledLive(latest, snapshot);

  const items = useMemo(() => toLiveItems(bundle?.service.items ?? []), [bundle]);
  const state = clampState(items, liveState);
  const proj = projState(items, state);
  const source = bundle?.service.items[state.itemIndex];

  // Avisa a los controles de cualquier equipo que hay una proyección abierta. Sin permiso para operar, solo muestra.
  const allowed = useRef(true);
  const signal = useCallback(
    (body: ScreenSignal = {}) => {
      if (!allowed.current) return;
      api(`/worship/live/${id}/screen`, { method: 'POST', body }).catch((e) => {
        if (e instanceof ApiError && e.status === 403) allowed.current = false;
      });
    },
    [id],
  );
  useEffect(() => {
    signal();
    const timer = setInterval(() => signal(), SCREEN_BEAT_MS);
    return () => clearInterval(timer);
  }, [signal]);
  // El final del video va por el canal local si el control está en este navegador; si no, por internet.
  const videoEvent = (event: 'ended' | 'error') => (localActive ? post({ type: `video-${event}` }) : signal({ event, itemIndex: state.itemIndex }));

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
          onEnded: () => videoEvent('ended'),
          onError: () => videoEvent('error'),
        }
      : null;

  // Pantalla completa del documento, o la de la ventana entera (abierta así por el control, o con F11).
  const [fullscreen, setFullscreen] = useState(false);
  useEffect(() => {
    const media = window.matchMedia('(display-mode: fullscreen)');
    const onChange = () => setFullscreen(!!document.fullscreenElement || media.matches);
    onChange();
    document.addEventListener('fullscreenchange', onChange);
    media.addEventListener('change', onChange);
    window.addEventListener('resize', onChange);
    return () => {
      document.removeEventListener('fullscreenchange', onChange);
      media.removeEventListener('change', onChange);
      window.removeEventListener('resize', onChange);
    };
  }, []);

  if (error) return <ErrorState error={error} onRetry={() => refetch()} />;
  if (!bundle) return <Loading />;

  return (
    // Un clic en cualquier parte pasa a pantalla completa: el navegador exige un gesto en esta misma ventana.
    <div className="fixed inset-0 bg-black" onClick={() => !fullscreen && void projectorFullscreen()} style={{ cursor: fullscreen ? 'none' : 'pointer' }}>
      <ProjectionSurface appearance={bundle.appearance} proj={proj} video={videoSource} rounded={false} className="h-full w-full" />
      {!fullscreen && (
        <div className="absolute inset-x-0 bottom-0 flex flex-wrap items-center justify-center gap-3 bg-gradient-to-t from-black/80 to-transparent p-4 text-sm text-white/80">
          <span className="inline-flex items-center gap-2 rounded-xl bg-white/15 px-4 py-2 font-medium text-white backdrop-blur">
            <Maximize className="size-4" />
            Haz clic para pantalla completa
          </span>
          <span>{localActive ? 'Conectada al control' : feed.connected ? 'Siguiendo el culto por internet' : 'Esperando al control…'}</span>
          <span className="hidden text-white/50 sm:inline">Esc sale de la pantalla completa.</span>
        </div>
      )}
    </div>
  );
}

/**
 * Pantalla completa. La ventana ya suele estar en el proyector (el control la abre ahí): se usa su pantalla.
 * Si quedó en la principal y hay permiso para elegir pantalla, va a la otra.
 */
async function projectorFullscreen() {
  const root = document.documentElement;
  if ((await screensPermission()) === 'granted') {
    const details = await screenDetails();
    if (details?.currentScreen.isPrimary) {
      const target = otherScreen(details);
      if (target && (await root.requestFullscreen({ screen: target } as FullscreenOptions).then(() => true, () => false))) return;
    }
  }
  await root.requestFullscreen().catch(() => {});
}
