'use client';

import { api, getActiveChurch } from '@/lib/api';
import type { Key } from './song';

export type MediaPurpose = 'SERVICE_VIDEO' | 'TRACK' | 'BACKGROUND' | 'LOGO' | 'PRESENTATION';

export interface Media {
  id: string;
  kind: 'VIDEO' | 'AUDIO' | 'IMAGE' | 'DOCUMENT';
  purpose: MediaPurpose;
  name: string;
  mime: string;
  size: number;
  url: string;
  /** Presentaciones: se convierten a imágenes después de subirlas. */
  status: 'UPLOADING' | 'PROCESSING' | 'READY' | 'FAILED';
  pageCount: number | null;
  error: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Imagen de una diapositiva; `index` empieza en 0. */
export const slideUrl = (mediaId: string, index: number) => `/api/worship/media/${mediaId}/slides/${index + 1}`;

export interface SongSummary {
  id: string;
  title: string;
  author: string | null;
  key: Key;
  updatedAt: string;
  hasTrack: boolean;
  firstLine: string;
  /** Al buscar: la línea de la letra que coincide. */
  matchLine: string | null;
}

export interface Song {
  id: string;
  title: string;
  author: string | null;
  key: Key;
  text: string;
  updatedAt: string;
  track: Media | null;
}

export type ServiceItem = { id: string; kind: 'song'; song: Song } | { id: string; kind: 'video'; media: Media } | { id: string; kind: 'slides'; media: Media };

export interface ServiceSummary {
  id: string;
  name: string;
  date: string | null;
  updatedAt: string;
  itemCount: number;
  /** El control publicó algo en los últimos minutos: el culto está en curso. */
  live: boolean;
}

/** Aviso de un músico al resto del equipo durante el culto. */
export interface TeamMessage {
  id: string;
  userId: string;
  name: string;
  text: string;
  at: number;
}

export interface Service {
  id: string;
  name: string;
  date: string | null;
  updatedAt: string;
  items: ServiceItem[];
}

export interface Appearance {
  background: string;
  backgroundMedia: Media | null;
  churchName: string;
  logo: Media | null;
  churchLogoUrl: string | null;
  updatedAt: string | null;
}

export interface Bundle {
  service: Service;
  appearance: Appearance;
  rev: string;
}

export const qk = {
  songs: (q = '') => ['worship', 'songs', q] as const,
  song: (id: string) => ['worship', 'song', id] as const,
  services: ['worship', 'services'] as const,
  bundle: (id: string) => ['worship', 'bundle', id] as const,
  media: (purpose: MediaPurpose) => ['worship', 'media', purpose] as const,
  appearance: ['worship', 'appearance'] as const,
  quickMessages: ['worship', 'quick-messages'] as const,
};

export const MEDIA_ACCEPT: Record<MediaPurpose, string> = {
  SERVICE_VIDEO: 'video/mp4,video/webm,video/quicktime,video/ogg',
  TRACK: 'audio/mpeg,audio/wav,audio/x-wav,audio/ogg,audio/mp4,audio/x-m4a,audio/aac,audio/flac,.mp3,.wav,.m4a',
  BACKGROUND: 'image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm',
  LOGO: 'image/png,image/svg+xml,image/jpeg,image/webp',
  PRESENTATION: '.pptx,.ppt,.ppsx,.pps,.odp,.pdf,application/vnd.openxmlformats-officedocument.presentationml.presentation,application/vnd.ms-powerpoint,application/vnd.oasis.opendocument.presentation,application/pdf',
};

type UploadStart = { direct: false } | { direct: true; mediaId: string; url: string; contentType: string };

/**
 * Sube un archivo de Escenario mostrando el avance.
 * Con S3/R2 va directo del navegador al bucket (URL firmada) y no pasa por el servidor; con almacenamiento local,
 * a través de la API. Usa XMLHttpRequest porque fetch no informa el progreso de la subida.
 */
export async function uploadMedia(file: File, purpose: MediaPurpose, onProgress?: (fraction: number) => void): Promise<Media> {
  const start = await api<UploadStart>('/worship/media/uploads', {
    method: 'POST',
    body: { purpose, filename: file.name, mime: file.type || 'application/octet-stream', size: file.size },
  });
  if (!start.direct) return uploadThroughApi(file, purpose, onProgress);
  await putToBucket(file, start.url, start.contentType, onProgress);
  return api<Media>(`/worship/media/${start.mediaId}/complete`, { method: 'POST' });
}

function putToBucket(file: File, url: string, contentType: string, onProgress?: (fraction: number) => void) {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    xhr.setRequestHeader('Content-Type', contentType);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total);
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`El almacenamiento rechazó el archivo (${xhr.status}). Prueba de nuevo.`)));
    // Un rechazo por CORS llega como error de red: el bucket no admite subidas desde este dominio.
    xhr.onerror = () => reject(new Error('No se pudo subir al almacenamiento. Revisa la conexión o la configuración CORS del bucket.'));
    xhr.send(file);
  });
}

/** Subida a través de la API (almacenamiento local). Si la sesión venció a mitad de camino, la renueva una vez. */
function uploadThroughApi(file: File, purpose: MediaPurpose, onProgress?: (fraction: number) => void, retry = true): Promise<Media> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api/worship/media?purpose=${purpose}`);
    xhr.withCredentials = true;
    const church = getActiveChurch();
    if (church) xhr.setRequestHeader('x-church-id', church);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total);
    xhr.onload = async () => {
      if (xhr.status === 401 && retry) {
        const ok = await fetch('/api/auth/refresh', { method: 'POST', credentials: 'include' }).then((r) => r.ok, () => false);
        if (ok) return uploadThroughApi(file, purpose, onProgress, false).then(resolve, reject);
      }
      let data: { message?: string | string[] } & Partial<Media> = {};
      try {
        data = JSON.parse(xhr.responseText);
      } catch {
        /* respuesta vacía o de un proxy */
      }
      if (xhr.status >= 200 && xhr.status < 300) return resolve(data as Media);
      if (xhr.status === 413) return reject(new Error('El archivo es demasiado grande'));
      const msg = Array.isArray(data.message) ? data.message[0] : data.message;
      reject(new Error(msg || 'No se pudo subir el archivo'));
    };
    xhr.onerror = () => reject(new Error('Se cortó la conexión mientras se subía el archivo'));
    const fd = new FormData();
    fd.append('file', file);
    xhr.send(fd);
  });
}

export const formatBytes = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/** m:ss */
export function clock(seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 0) seconds = 0;
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}
