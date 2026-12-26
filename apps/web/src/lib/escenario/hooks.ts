'use client';

import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, openEventStream } from '@/lib/api';
import { readEvents } from '@/lib/live-chat';
import { qk, type Bundle, type ServiceItem, type TeamMessage } from './api';
import { MAX_SHIFT, MIN_SHIFT, type ChordView } from './chords';
import { followItem, INITIAL_STATE, liveReducer, MESSAGE_MS, type LiveEvent, type LiveItem, type LiveState } from './live';
import { parseSong } from './song';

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

/** Tiempo máximo que se espera la versión nueva del servicio antes de seguir con la que hay. */
const SETTLE_MS = 3000;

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

export interface Snapshot {
  state: LiveState;
  rev: string;
  at: number;
}

const savedKey = (serviceId: string) => `kahal:escenario:live:${serviceId}`;

/** Un estado guardado sirve para retomar el culto si tiene menos de seis horas. */
const RESUME_MS = 6 * 60 * 60 * 1000;
/** Mientras el control está en vivo, vuelve a publicar cada tanto aunque nada cambie: el culto sigue figurando en vivo. */
const HEARTBEAT_PUBLISH_MS = 4 * 60_000;

/**
 * Estado en vivo del control: aplica los eventos con el reducer, lo guarda en el dispositivo
 * y lo publica en la API para los músicos (de a un envío por vez, siempre el último).
 * Solo publica con `active` (modo En vivo) y desde la primera acción del operador (o al retomar un culto en curso):
 * abrir un servicio para mirarlo o prepararlo no lo muestra en vivo a los músicos.
 */
export function useLiveControl(serviceId: string, items: LiveItem[], rev: string, active = true) {
  const [state, setState] = useState<LiveState>(INITIAL_STATE);
  const [ready, setReady] = useState(false);
  const [online, setOnline] = useState(true);
  const [started, setStarted] = useState(false);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const stateRef = useRef(state);
  stateRef.current = state;

  // Retoma el último estado (de este dispositivo o del servidor) si el operador recargó la página a mitad del culto.
  useEffect(() => {
    let cancelled = false;
    const local = (() => {
      try {
        return JSON.parse(localStorage.getItem(savedKey(serviceId)) ?? 'null') as Snapshot | null;
      } catch {
        return null;
      }
    })();
    api<{ snapshot: Snapshot | null }>(`/worship/live/${serviceId}`)
      .catch(() => ({ snapshot: null }))
      .then(({ snapshot }) => {
        if (cancelled) return;
        const best = [local, snapshot].filter((s): s is Snapshot => !!s && Date.now() - s.at < RESUME_MS).sort((a, b) => b.at - a.at)[0];
        if (best) {
          setState({ ...INITIAL_STATE, ...best.state, message: null, videoPlaying: false, videoPaused: false, trackPlaying: false });
          setStarted(true);
        }
        setReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, [serviceId]);

  // Si el servicio cambió (se agregó, movió o quitó un elemento), el actual sigue en pantalla.
  const prevItems = useRef(items);
  useEffect(() => {
    const prev = prevItems.current;
    prevItems.current = items;
    setState((s) => followItem(prev, items, s));
  }, [items]);

  const dispatch = useCallback((event: LiveEvent) => {
    setStarted(true);
    setState((s) => liveReducer(itemsRef.current, s, event));
  }, []);

  // El aviso a los músicos se limpia solo.
  useEffect(() => {
    if (!state.message) return;
    const t = setTimeout(() => dispatch({ type: 'CLEAR_MESSAGE' }), MESSAGE_MS);
    return () => clearTimeout(t);
  }, [state.messageSeq, state.message, dispatch]);

  // Publicación: un envío en vuelo y, como mucho, uno pendiente (el último estado).
  const pending = useRef<Snapshot | null>(null);
  const sending = useRef(false);
  const flush = useCallback(async () => {
    if (sending.current) return;
    sending.current = true;
    while (pending.current) {
      const snapshot = pending.current;
      pending.current = null;
      try {
        await api(`/worship/live/${serviceId}`, { method: 'POST', body: { state: snapshot.state, rev: snapshot.rev } });
        setOnline(true);
      } catch {
        setOnline(false);
        // Se reintenta con el estado más nuevo que haya.
        pending.current ??= snapshot;
        await new Promise((r) => setTimeout(r, 3000));
      }
    }
    sending.current = false;
  }, [serviceId]);

  useEffect(() => {
    // Sin la versión del servicio todavía no se publica: los músicos recargarían el servicio sin necesidad.
    if (!ready || !started || !rev) return;
    const snapshot = { state, rev, at: Date.now() };
    // Se guarda solo un culto que empezó: si no, abrir el servicio otra vez lo daría por retomado.
    try {
      localStorage.setItem(savedKey(serviceId), JSON.stringify(snapshot));
    } catch {
      /* sin espacio */
    }
    if (!active) return;
    pending.current = snapshot;
    void flush();
  }, [state, rev, ready, active, started, serviceId, flush]);

  useEffect(() => {
    if (!ready || !active || !started || !rev) return;
    const timer = setInterval(() => {
      pending.current = { state: stateRef.current, rev, at: Date.now() };
      void flush();
    }, HEARTBEAT_PUBLISH_MS);
    return () => clearInterval(timer);
  }, [ready, active, started, rev, flush]);

  return { state, dispatch, ready, online };
}

/**
 * Estado en vivo publicado por el control, para los músicos (y la proyección en otro equipo).
 * Se reconecta solo si se corta la red.
 */
export function useLiveFeed(serviceId: string, enabled = true, onMessage?: (m: TeamMessage) => void) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [connected, setConnected] = useState(false);
  const onMessageRef = useRef(onMessage);
  onMessageRef.current = onMessage;

  useEffect(() => {
    if (!enabled) return;
    const abort = new AbortController();
    let retry = 0;
    const onEvent = (type: string, data: string) => {
      if (type === 'ready') {
        retry = 0;
        setConnected(true);
      } else if (type === 'state') {
        try {
          const next = JSON.parse(data) as Snapshot;
          setSnapshot((prev) => (prev && prev.at > next.at ? prev : next));
        } catch {
          /* evento dañado */
        }
      } else if (type === 'message') {
        try {
          onMessageRef.current?.(JSON.parse(data) as TeamMessage);
        } catch {
          /* evento dañado */
        }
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
        setConnected(false);
        retry += 1;
        await new Promise((r) => setTimeout(r, Math.min(10_000, 500 * 2 ** Math.min(retry, 5))));
      }
    })();
    return () => abort.abort();
  }, [serviceId, enabled]);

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
