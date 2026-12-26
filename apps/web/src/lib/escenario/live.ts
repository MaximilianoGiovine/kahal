/**
 * Motor en vivo: un único estado y un reducer puro que lo cambia con eventos.
 * Lo usan el control del operador, la ventana de proyección y la vista de músicos.
 */
import type { Section } from './song';

export interface LiveSongItem {
  kind: 'song';
  id: string;
  title: string;
  sections: Section[];
  hasTrack: boolean;
}

export interface LiveVideoItem {
  kind: 'video';
  id: string;
  title: string;
}

/** Presentación (sermón con diapositivas): cada diapositiva es una imagen. */
export interface LiveSlidesItem {
  kind: 'slides';
  id: string;
  title: string;
  mediaId: string;
  /** Diapositivas listas. 0 mientras se convierte o si falló. */
  count: number;
}

export type LiveItem = LiveSongItem | LiveVideoItem | LiveSlidesItem;

/** Partes por las que avanza el botón: las de una canción o las diapositivas de una presentación. */
export const partCount = (item: LiveItem | undefined) => (item?.kind === 'song' ? item.sections.length : item?.kind === 'slides' ? item.count : 0);
const hasParts = (item: LiveItem | undefined): item is LiveSongItem | LiveSlidesItem => item?.kind === 'song' || item?.kind === 'slides';

export interface LiveState {
  /** Elemento actual del servicio. */
  itemIndex: number;
  /** Parte actual de una canción o diapositiva actual de una presentación (desde 0). */
  sectionIndex: number;
  /** Pantalla en blanco temporal. */
  blank: boolean;
  /** Un video está en la proyección. */
  videoPlaying: boolean;
  /** El video se pausó desde el control (sigue en pantalla). */
  videoPaused: boolean;
  /** El último video no se pudo reproducir. */
  videoError: boolean;
  /** La pista de audio suena. */
  trackPlaying: boolean;
  /** Aviso a los músicos. Se limpia a los 6 segundos. */
  message: string | null;
  /** Cambia con cada aviso: el mismo texto dos veces vuelve a mostrarse. */
  messageSeq: number;
}

export type LiveEvent =
  | { type: 'NEXT' }
  | { type: 'PREV' }
  | { type: 'GOTO_ITEM'; index: number }
  | { type: 'GOTO_SECTION'; index: number }
  | { type: 'TOGGLE_BLANK' }
  | { type: 'VIDEO_ENDED' }
  | { type: 'VIDEO_ERROR' }
  | { type: 'STOP_VIDEO' }
  | { type: 'VIDEO_PAUSE_TOGGLE' }
  | { type: 'TRACK_PLAY_PAUSE' }
  | { type: 'TRACK_ERROR' }
  | { type: 'SEND_MESSAGE'; text: string }
  | { type: 'CLEAR_MESSAGE' };

export const MESSAGE_MAX = 40;
export const MESSAGE_MS = 6000;

export const INITIAL_STATE: LiveState = {
  itemIndex: 0,
  sectionIndex: 0,
  blank: false,
  videoPlaying: false,
  videoPaused: false,
  videoError: false,
  trackPlaying: false,
  message: null,
  messageSeq: 0,
};

export type ProjState =
  | { kind: 'video'; item: LiveVideoItem }
  | { kind: 'logo' }
  | { kind: 'lyrics'; section: Section }
  | { kind: 'slide'; item: LiveSlidesItem; index: number };

/** La congregación está viendo letra o una diapositiva: se puede poner la pantalla en blanco. */
const showsContent = (p: ProjState) => p.kind === 'lyrics' || p.kind === 'slide';

const currentItem = (items: LiveItem[], s: LiveState): LiveItem | undefined => items[s.itemIndex];

/** La parte tiene letra para proyectar (no solo acordes). */
const hasLyrics = (section: Section) => section.lines.some((l) => l.replace(/\[[^\]]*\]/g, '').trim());

/** Qué ve la congregación, en orden de prioridad: video, pantalla en blanco, letra; si no, el logo. */
export function projState(items: LiveItem[], s: LiveState): ProjState {
  const item = currentItem(items, s);
  if (item?.kind === 'video' && s.videoPlaying) return { kind: 'video', item };
  if (s.blank) return { kind: 'logo' };
  if (item?.kind === 'song') {
    const section = item.sections[s.sectionIndex];
    // La intro nunca proyecta letra: los músicos la ven con acordes y la congregación ve el logo.
    // Lo mismo una parte de solo acordes (un interludio instrumental): en vez de una pantalla vacía, el logo.
    if (!section || section.type === 'intro' || !hasLyrics(section)) return { kind: 'logo' };
    return { kind: 'lyrics', section };
  }
  if (item?.kind === 'slides' && s.sectionIndex < item.count) return { kind: 'slide', item, index: s.sectionIndex };
  return { kind: 'logo' };
}

function gotoItem(items: LiveItem[], s: LiveState, index: number): LiveState {
  if (index < 0 || index >= items.length) return s;
  return { ...s, itemIndex: index, sectionIndex: 0, blank: false, videoPlaying: false, videoPaused: false, videoError: false, trackPlaying: false };
}

const stopVideo = (s: LiveState): LiveState => ({ ...s, videoPlaying: false, videoPaused: false });

export function liveReducer(items: LiveItem[], s: LiveState, e: LiveEvent): LiveState {
  const item = currentItem(items, s);
  const hasNextItem = s.itemIndex < items.length - 1;
  switch (e.type) {
    case 'NEXT': {
      if (hasParts(item)) {
        if (s.sectionIndex < partCount(item) - 1) return { ...s, sectionIndex: s.sectionIndex + 1, blank: false };
        return hasNextItem ? gotoItem(items, s, s.itemIndex + 1) : s;
      }
      if (item?.kind === 'video') {
        if (!s.videoPlaying) return { ...s, videoPlaying: true, videoPaused: false, videoError: false, trackPlaying: false, blank: false };
        return hasNextItem ? gotoItem(items, s, s.itemIndex + 1) : stopVideo(s);
      }
      return s;
    }
    case 'PREV': {
      if (hasParts(item) && s.sectionIndex > 0) return { ...s, sectionIndex: s.sectionIndex - 1, blank: false };
      if (item?.kind === 'video' && s.videoPlaying) return stopVideo(s);
      return s.itemIndex > 0 ? gotoItem(items, s, s.itemIndex - 1) : { ...s, blank: false };
    }
    case 'GOTO_ITEM':
      return gotoItem(items, s, e.index);
    case 'GOTO_SECTION': {
      if (!hasParts(item) || e.index < 0 || e.index >= partCount(item)) return s;
      return { ...s, sectionIndex: e.index, blank: false };
    }
    case 'TOGGLE_BLANK': {
      if (s.videoPlaying) return s;
      if (!s.blank && !showsContent(projState(items, s))) return s;
      return { ...s, blank: !s.blank };
    }
    case 'VIDEO_ENDED':
      if (!s.videoPlaying) return s;
      return hasNextItem ? gotoItem(items, s, s.itemIndex + 1) : stopVideo(s);
    case 'VIDEO_ERROR':
      return { ...stopVideo(s), videoError: true };
    case 'STOP_VIDEO':
      return s.videoPlaying ? stopVideo(s) : s;
    case 'VIDEO_PAUSE_TOGGLE':
      return s.videoPlaying ? { ...s, videoPaused: !s.videoPaused } : s;
    case 'TRACK_PLAY_PAUSE': {
      if (item?.kind !== 'song' || !item.hasTrack) return s;
      return { ...s, trackPlaying: !s.trackPlaying };
    }
    case 'TRACK_ERROR':
      return { ...s, trackPlaying: false };
    case 'SEND_MESSAGE': {
      const text = e.text.trim().slice(0, MESSAGE_MAX);
      return text ? { ...s, message: text, messageSeq: s.messageSeq + 1 } : s;
    }
    case 'CLEAR_MESSAGE':
      return s.message === null ? s : { ...s, message: null };
  }
}

/** Ajusta el estado si el servicio cambió mientras estaba en vivo (se quitaron elementos o partes). */
export function clampState(items: LiveItem[], s: LiveState): LiveState {
  if (!items.length) return s.itemIndex === 0 && s.sectionIndex === 0 ? s : { ...s, itemIndex: 0, sectionIndex: 0, videoPlaying: false };
  const itemIndex = Math.min(Math.max(0, s.itemIndex), items.length - 1);
  const item = items[itemIndex];
  const sectionIndex = hasParts(item) ? Math.min(Math.max(0, s.sectionIndex), Math.max(0, partCount(item) - 1)) : 0;
  const videoPlaying = item.kind === 'video' && s.videoPlaying;
  if (itemIndex === s.itemIndex && sectionIndex === s.sectionIndex && videoPlaying === s.videoPlaying) return s;
  return { ...s, itemIndex, sectionIndex, videoPlaying, trackPlaying: itemIndex === s.itemIndex && s.trackPlaying };
}

/**
 * El servicio cambió en vivo: se sigue el elemento actual por su id, aunque haya cambiado de posición.
 * Si ya no está, se ajustan los índices.
 */
export function followItem(prev: LiveItem[], next: LiveItem[], s: LiveState): LiveState {
  const id = prev[s.itemIndex]?.id;
  const index = id === undefined ? -1 : next.findIndex((i) => i.id === id);
  return clampState(next, index >= 0 && index !== s.itemIndex ? { ...s, itemIndex: index } : s);
}

export const itemIcon = (item: LiveItem) => (item.kind === 'song' ? '♪' : item.kind === 'slides' ? '▣' : '▶');

/** Texto del botón grande, que dice lo que hará. */
export function nextLabel(items: LiveItem[], s: LiveState): { label: string; disabled: boolean } {
  const item = currentItem(items, s);
  const next = items[s.itemIndex + 1];
  if (!item) return { label: 'Fin del servicio', disabled: true };
  if (item.kind === 'video') {
    if (!s.videoPlaying) return { label: '▶ Reproducir video', disabled: false };
    return { label: next ? 'Terminar video y seguir' : 'Terminar video', disabled: false };
  }
  if (item.kind === 'slides') {
    if (s.sectionIndex < item.count - 1) return { label: `Siguiente: diapositiva ${s.sectionIndex + 2} de ${item.count}`, disabled: false };
  } else {
    const upcoming = item.sections[s.sectionIndex + 1];
    if (upcoming) return { label: `Siguiente: ${upcoming.label}`, disabled: false };
  }
  if (next) return { label: `Siguiente: ${itemIcon(next)} ${next.title}`, disabled: false };
  return { label: 'Fin del servicio', disabled: true };
}

export function canPrev(items: LiveItem[], s: LiveState) {
  const item = currentItem(items, s);
  if (item?.kind === 'video' && s.videoPlaying) return true;
  return s.itemIndex > 0 || s.sectionIndex > 0;
}

export function canBlank(items: LiveItem[], s: LiveState) {
  return !s.videoPlaying && (s.blank || showsContent(projState(items, s)));
}

/** Lo que viene después, para la vista de músicos. */
export type UpNext = { kind: 'section'; section: Section } | { kind: 'slide'; item: LiveSlidesItem; index: number } | { kind: 'item'; item: LiveItem } | { kind: 'end' };

export function upNext(items: LiveItem[], s: LiveState): UpNext {
  const item = currentItem(items, s);
  if (item?.kind === 'song') {
    const section = item.sections[s.sectionIndex + 1];
    if (section) return { kind: 'section', section };
  }
  if (item?.kind === 'slides' && s.sectionIndex < item.count - 1) return { kind: 'slide', item, index: s.sectionIndex + 1 };
  const next = items[s.itemIndex + 1];
  return next ? { kind: 'item', item: next } : { kind: 'end' };
}
