'use client';

import type { LiveState } from './live';

/**
 * Canal entre el control y la ventana de proyección del mismo navegador (BroadcastChannel): no depende de internet
 * y tiene la menor demora posible. Los músicos, en otros dispositivos, reciben el estado por la API (SSE).
 */
export type ControlMessage =
  | { type: 'snapshot'; state: LiveState; rev: string; videoTime?: number }
  | { type: 'seek'; time: number };

export type ProjectorMessage =
  | { type: 'hello' }
  | { type: 'heartbeat' }
  | { type: 'video-progress'; time: number; duration: number }
  | { type: 'video-ended' }
  | { type: 'video-error' };

export const channelName = (serviceId: string) => `kahal-escenario:${serviceId}`;

export function openChannel(serviceId: string): BroadcastChannel | null {
  return typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(channelName(serviceId));
}

/** El control considera conectada la proyección mientras recibe latidos. */
export const HEARTBEAT_MS = 1000;
export const HEARTBEAT_TIMEOUT_MS = 3500;
