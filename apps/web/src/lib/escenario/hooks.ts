'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { api, openEventStream } from '@/lib/api';
import { readEvents } from '@/lib/live-chat';
import { qk, type Bundle, type ServiceItem, type TeamMessage } from './api';
import { MAX_SHIFT, MIN_SHIFT, type ChordView } from './chords';
import { INITIAL_STATE, MESSAGE_MS, type LiveEvent, type LiveItem, type LiveState } from './live';
import { parseSong } from './song';
import { LiveSync, RESUME_MS, SETTLE_MS, versionOf, type PublishResult, type Snapshot } from './sync';

/** Elementos del servicio para el motor en vivo, con las partes ya derivadas del texto. */
export function toLiveItems(items: ServiceItem[]): LiveItem[] {
  return items.map((i) =>
    i.kind === 'song'
      ? { kind: 'song', id: i.id, title: i.song.title, sections: parseSong(i.song.text), hasTrack: !!i.song.track }
      : i.kind === 'slides'
        ? { kind: 'slides', id: i.id, title: i.media.name, mediaId: i.media.id, count: i.media.status === 'READY' ? (i.media.pageCount ?? 0) : 0 }
        : { kind: 'video', id: i.id, title: i.media.name },
  );
}

const converting = (b: Bundle | undefined) => !!b?.service.items.some((i) => i.kind === 'slides' && i.media.status === 'PROCESSING');

/** Paquete del servicio. Mientras alguna presentación se convierte, se vuelve a pedir cada pocos segundos. */
export function useBundle(serviceId: string) {
  return useQuery({
    queryKey: qk.bundle(serviceId),
    queryFn: () => api<Bundle>(`/worship/services/${serviceId}/bundle`),
    refetchInterval: (q) => (converting(q.state.data) ? 3000 : false),
  });
}

/**
 * Paquete y estado que corresponden a la misma versión del servicio. Al cambiar el servicio en vivo, el estado llega
 * antes que la lista nueva: aplicado a la vieja, mostraría por un instante otra canción. Hasta recargar se mantiene
 * lo anterior; si la recarga tarda demasiado, se sigue con lo que hay para no congelar la pantalla.
 */
export function useSettledLive(bundle: Bundle | undefined, snapshot: Pick<Snapshot, 'state' | 'rev'> | null) {
  const state = snapshot?.state ?? INITIAL_STATE;
  const matches = !snapshot || !bundle || snapshot.rev === bundle.rev;
  const pair = `${snapshot?.rev}|${bundle?.rev}`;
  const [expired, setExpired] = useState<string | null>(null);
  useEffect(() => {
    if (matches) return;
    const t = setTimeout(() => setExpired(pair), SETTLE_MS);
    return () => clearTimeout(t);
  }, [matches, pair]);
  const last = useRef({ bundle, state });
  if (matches || expired === pair || !last.current.bundle) last.current = { bundle, state };
  return last.current;
}

const savedKey = (serviceId: string) => `kahal:escenario:live:${serviceId}`;

/** Mientras el control está en vivo, avisa cada tanto aunque nada cambie: el culto sigue figurando en vivo. */
const HEARTBEAT_PUBLISH_MS = 4 * 60_000;
/** Sin señales de una proyección en otro equipo durante este tiempo, se la da por cerrada. */
const SCREEN_TIMEOUT_MS = 25_000;
export const SCREEN_BEAT_MS = 10_000;

/**
 * Control en vivo, sincronizado con cualquier otro control del mismo servicio (ver `LiveSync`).
 * Abrir un servicio para mirarlo o prepararlo no lo muestra en vivo: empieza con la primera acción de un operador.
 */
export function useLiveControl(serviceId: string, items: LiveItem[], rev: string, active = true) {
  const qc = useQueryClient();
  const [, render] = useState(0);
  const sync = useMemo(
    () =>
      new LiveSync({
        origin: crypto.getRandomValues(new Uint32Array(4)).join('-'),
        publish: (body) => api<PublishResult>(`/worship/live/${serviceId}`, { method: 'POST', body }),
        refetch: () => void qc.invalidateQueries({ queryKey: qk.bundle(serviceId) }),
        onChange: () => render((n) => n + 1),
      }),
    [serviceId, qc],
  );
  const { state } = sync;
  sync.active = active;

  useEffect(() => {
    sync.start();
    return () => sync.stop();
  }, [sync]);
  // Antes que los efectos de los componentes: el buscador salta a la canción agregada en cuanto aparece en la lista.
  useLayoutEffect(() => sync.setService(items, rev), [sync, items, rev]);

  // Retoma el culto si el operador recargó la página: lo que diga el servidor o, si no tiene nada, este dispositivo.
  useEffect(() => {
    if (!rev) return;
    let cancelled = false;
    api<{ snapshot: Snapshot | null }>(`/worship/live/${serviceId}`)
      .catch(() => ({ snapshot: null }))
      .then(({ snapshot }) => {
        if (cancelled) return;
        if (snapshot) return sync.receive(snapshot);
        try {
          const local = JSON.parse(localStorage.getItem(savedKey(serviceId)) ?? 'null') as Snapshot | null;
          if (local && Date.now() - local.at < RESUME_MS) sync.restore(local);
        } catch {
          /* dato dañado */
        }
      });
    return () => {
      cancelled = true;
    };
  }, [sync, serviceId, !!rev]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!sync.started || !rev) return;
    try {
      localStorage.setItem(savedKey(serviceId), JSON.stringify({ state, rev, at: Date.now() } satisfies Snapshot));
    } catch {
      /* sin espacio */
    }
  }, [sync, state, rev, serviceId]);

  const dispatch = useCallback((event: LiveEvent) => sync.dispatch(event), [sync]);
  const takeMedia = useCallback(() => sync.takeMedia(), [sync]);

  // El aviso a los músicos lo limpia el control que lo mandó.
  useEffect(() => {
    if (!state.message || !sync.messageHere) return;
    const t = setTimeout(() => dispatch({ type: 'CLEAR_MESSAGE' }), MESSAGE_MS);
    return () => clearTimeout(t);
  }, [state.messageSeq, state.message, sync, dispatch]);

  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => void sync.beat(), HEARTBEAT_PUBLISH_MS);
    return () => clearInterval(timer);
  }, [sync, active]);

  // Cambios de otros controles, avisos de los músicos y señales de las proyecciones abiertas en otros equipos.
  const [teamMessages, setTeamMessages] = useState<TeamMessage[]>([]);
  const [screenAt, setScreenAt] = useState(0);
  const { connected } = useLiveFeed(serviceId, true, {
    onSnapshot: (s) => sync.receive(s),
    onMessage: (m) => {
      setTeamMessages((list) => [m, ...list.filter((x) => x.id !== m.id)].slice(0, 5));
      if (sync.active) toast(`${m.name}: ${m.text}`, { icon: '📣', duration: 6000 });
    },
    onScreen: (e) => {
      setScreenAt(Date.now());
      if (!e.event || !sync.active || e.itemIndex !== sync.state.itemIndex || !sync.state.videoPlaying) return;
      dispatch({ type: e.event === 'ended' ? 'VIDEO_ENDED' : 'VIDEO_ERROR' });
    },
  });
  useEffect(() => {
    if (!screenAt) return;
    const t = setTimeout(() => setScreenAt(0), SCREEN_TIMEOUT_MS);
    return () => clearTimeout(t);
  }, [screenAt]);

  return { state, dispatch, online: sync.online && connected, mediaHere: sync.mediaHere, takeMedia, teamMessages, remoteScreen: screenAt > 0 };
}

export type LiveControl = ReturnType<typeof useLiveControl>;

/** Señal de una proyección abierta: `event` cuando su video terminó o falló. */
export interface ScreenSignal {
  event?: 'ended' | 'error';
  itemIndex?: number;
}

interface FeedHandlers {
  onSnapshot?: (s: Snapshot) => void;
  onMessage?: (m: TeamMessage) => void;
  onScreen?: (s: ScreenSignal) => void;
}

/**
 * Estado en vivo publicado por el control, para los controles, los músicos y la proyección en otro equipo.
 * Se reconecta solo si se corta la red.
 */
export function useLiveFeed(serviceId: string, enabled = true, handlers?: FeedHandlers) {
  const qc = useQueryClient();
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [connected, setConnected] = useState(false);
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;

  useEffect(() => {
    if (!enabled) return;
    const abort = new AbortController();
    let retry = 0;
    let dropped = false;
    const reload = () => void qc.invalidateQueries({ queryKey: qk.bundle(serviceId) });
    const onEvent = (type: string, data: string) => {
      if (type === 'ready') {
        retry = 0;
        setConnected(true);
        // Mientras no hubo conexión, el servicio pudo cambiar.
        if (dropped) reload();
        return;
      }
      if (type === 'changed') return reload();
      if (!['state', 'message', 'screen'].includes(type)) return;
      let value: unknown;
      try {
        value = JSON.parse(data);
      } catch {
        return; // evento dañado
      }
      if (type === 'message') handlersRef.current?.onMessage?.(value as TeamMessage);
      else if (type === 'screen') handlersRef.current?.onScreen?.(value as ScreenSignal);
      else {
        const next = value as Snapshot;
        setSnapshot((prev) => (prev && versionOf(prev) >= versionOf(next) ? prev : next));
        handlersRef.current?.onSnapshot?.(next);
      }
    };
    (async () => {
      while (!abort.signal.aborted) {
        try {
          const res = await openEventStream(`/worship/live/${serviceId}/events`, abort.signal);
          if ([401, 403, 404].includes(res.status)) return;
          if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
          await readEvents(res.body, onEvent);
        } catch {
          if (abort.signal.aborted) return;
        }
        dropped = true;
        setConnected(false);
        retry += 1;
        await new Promise((r) => setTimeout(r, Math.min(10_000, 500 * 2 ** Math.min(retry, 5))));
      }
    })();
    return () => abort.abort();
  }, [serviceId, enabled, qc]);

  return { snapshot, connected };
}

// Ajustes personales del músico: solo en su dispositivo.

export interface StageSettings {
  view: ChordView;
  /** Transposición por canción, en semitonos. */
  shifts: Record<string, number>;
  scale: number;
}

const SETTINGS_KEY = 'kahal:escenario:stage';
const DEFAULT_SETTINGS: StageSettings = { view: 'chords', shifts: {}, scale: 1 };
export const MIN_SCALE = 0.6;
export const MAX_SCALE = 2.2;

export function useStageSettings() {
  const [settings, setSettings] = useState<StageSettings>(DEFAULT_SETTINGS);
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? 'null');
      if (saved) setSettings({ ...DEFAULT_SETTINGS, ...saved });
    } catch {
      /* ajustes dañados */
    }
  }, []);
  const update = useCallback((patch: (s: StageSettings) => StageSettings) => {
    setSettings((s) => {
      const next = patch(s);
      try {
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
      } catch {
        /* sin storage */
      }
      return next;
    });
  }, []);
  return useMemo(
    () => ({
      settings,
      setView: (view: ChordView) => update((s) => ({ ...s, view })),
      shiftOf: (songId: string) => settings.shifts[songId] ?? 0,
      shift: (songId: string, delta: number) =>
        update((s) => ({ ...s, shifts: { ...s.shifts, [songId]: Math.max(MIN_SHIFT, Math.min(MAX_SHIFT, (s.shifts[songId] ?? 0) + delta)) } })),
      zoom: (delta: number) => update((s) => ({ ...s, scale: Math.round(Math.max(MIN_SCALE, Math.min(MAX_SCALE, s.scale + delta)) * 10) / 10 })),
    }),
    [settings, update],
  );
}

/** Mantiene la pantalla encendida mientras la página está visible (tablets de los músicos, proyector). */
export function useWakeLock() {
  useEffect(() => {
    if (!('wakeLock' in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    const request = () => {
      if (document.visibilityState !== 'visible') return;
      navigator.wakeLock
        .request('screen')
        .then((l) => (lock = l))
        .catch(() => {});
    };
    request();
    document.addEventListener('visibilitychange', request);
    return () => {
      document.removeEventListener('visibilitychange', request);
      void lock?.release().catch(() => {});
    };
  }, []);
}

/** Atajos de teclado del modo En vivo. No actúan mientras se escribe en un campo. */
export function useLiveHotkeys(dispatch: (e: LiveEvent) => void, enabled = true) {
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName))) return;
      const map: Record<string, LiveEvent> = {
        ArrowRight: { type: 'NEXT' },
        PageDown: { type: 'NEXT' },
        ArrowLeft: { type: 'PREV' },
        PageUp: { type: 'PREV' },
        b: { type: 'TOGGLE_BLANK' },
        B: { type: 'TOGGLE_BLANK' },
        Escape: { type: 'STOP_VIDEO' },
      };
      const event = map[e.key];
      if (!event) return;
      e.preventDefault();
      dispatch(event);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [dispatch, enabled]);
}
