/**
 * Sincronización del control En vivo con los demás controles. Sin React ni red propia, para poder probarla.
 *
 * El servidor guarda un único estado con versión. Cada cambio local se ve al instante y se envía indicando de qué
 * versión parte; si otro operador cambió antes, el servidor lo rechaza y este control toma el estado vigente.
 */
import { clampState, followItem, INITIAL_STATE, liveReducer, type LiveEvent, type LiveItem, type LiveState } from './live.ts';

export interface Snapshot {
  state: LiveState;
  rev: string;
  at: number;
  /** Versión: ordena los estados. */
  v?: number;
  origin?: string | null;
}

export interface PublishBody {
  state: LiveState;
  rev: string;
  base?: number;
  origin: string;
  beat?: boolean;
}

export type PublishResult = { ok: boolean; snapshot: Snapshot };

export const versionOf = (s: Snapshot) => s.v ?? s.at;

/** Un estado guardado sirve para retomar el culto si tiene menos de seis horas. */
export const RESUME_MS = 6 * 60 * 60 * 1000;
/** Con menos de esto, el culto está en curso aunque este control esté en Preparar. */
const ONGOING_MS = 15 * 60 * 1000;
/** Tiempo máximo que se espera la versión nueva del servicio antes de aplicar un estado con la que hay. */
export const SETTLE_MS = 3000;
const RETRY_MS = 3000;

const sameState = (a: LiveState, b: LiveState) => (Object.keys(INITIAL_STATE) as (keyof LiveState)[]).every((k) => (a[k] ?? null) === (b[k] ?? null));

export interface LiveSyncOptions {
  origin: string;
  publish: (body: PublishBody) => Promise<PublishResult>;
  /** El estado llegó con otra versión del servicio: hay que volver a pedirlo. */
  refetch: () => void;
  onChange: () => void;
  retryMs?: number;
  settleMs?: number;
}

export class LiveSync {
  state: LiveState = INITIAL_STATE;
  online = true;
  /** El culto empezó: alguien ya manejó este servicio. */
  started = false;
  /** El video o la pista se inició en este control: suena aquí y no en los demás. */
  mediaHere = false;
  /** El aviso a los músicos salió de este control, que es el que lo limpia. */
  messageHere = false;
  active = true;

  private readonly opts: LiveSyncOptions;
  private items: LiveItem[] = [];
  private rev = '';
  /** Último estado aceptado por el servidor. */
  private server: Snapshot | null = null;
  /** Estado de otro control que espera la versión nueva del servicio. */
  private waiting: Snapshot | null = null;
  private waitTimer: ReturnType<typeof setTimeout> | undefined;
  /** Lo más nuevo que llegó mientras se enviaba un cambio propio. */
  private during: Snapshot | null = null;
  private dirty = false;
  private sending = false;
  private stopped = false;

  constructor(opts: LiveSyncOptions) {
    this.opts = opts;
  }

  start() {
    this.stopped = false;
    if (this.dirty) void this.flush();
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.waitTimer);
  }

  dispatch(event: LiveEvent) {
    const prev = this.state;
    const next = liveReducer(this.items, prev, event);
    if (next === prev) return;
    if ((next.videoPlaying && !prev.videoPlaying) || (next.trackPlaying && !prev.trackPlaying)) this.mediaHere = true;
    if (event.type === 'SEND_MESSAGE') this.messageHere = true;
    this.clearWaiting();
    this.started = true;
    this.state = next;
    this.push();
  }

  /** Reproduce en este control lo que inició otro que ya no está. */
  takeMedia() {
    this.mediaHere = true;
    this.opts.onChange();
  }

  /** Cambió la lista del servicio (o su versión): el elemento actual sigue en pantalla. */
  setService(items: LiveItem[], rev: string) {
    const prev = this.items;
    if (prev === items && this.rev === rev) return;
    const changed = !!this.rev && this.rev !== rev;
    this.items = items;
    this.rev = rev;
    if (this.waiting) {
      this.apply(this.waiting);
      return;
    }
    const next = followItem(prev, items, this.state);
    if (next !== this.state) {
      this.state = next;
      this.opts.onChange();
    }
    const ongoing = this.active || (!!this.server && Date.now() - this.server.at < ONGOING_MS);
    if (changed && this.started && ongoing && this.server?.rev !== rev) this.push();
  }

  /** Estado que llega del servidor: de otro control, propio o el último guardado al conectarse. */
  receive(snapshot: Snapshot) {
    if (this.server && versionOf(snapshot) <= versionOf(this.server)) return;
    if (this.sending || this.dirty) {
      if (!this.during || versionOf(snapshot) > versionOf(this.during)) this.during = snapshot;
      return;
    }
    this.adopt(snapshot);
  }

  /** Retoma lo guardado en este dispositivo cuando el servidor no tiene nada. */
  restore(snapshot: Snapshot) {
    if (this.started || this.server) return;
    this.started = true;
    this.state = clampState(this.items, { ...INITIAL_STATE, ...snapshot.state, message: null, videoPlaying: false, videoPaused: false, trackPlaying: false });
    this.push();
  }

  /** Mantiene el culto como "en vivo" aunque nadie toque nada. */
  async beat() {
    if (!this.active || !this.started || !this.rev || this.sending || this.dirty) return;
    try {
      const res = await this.opts.publish({ ...this.body(), beat: true });
      if (!res.ok) this.receive(res.snapshot);
      else if (!this.server || versionOf(res.snapshot) > versionOf(this.server)) this.server = res.snapshot;
    } catch {
      /* el próximo latido o cambio lo intenta de nuevo */
    }
  }

  private body(): PublishBody {
    return { state: this.state, rev: this.rev, base: this.server ? versionOf(this.server) : undefined, origin: this.opts.origin };
  }

  private push() {
    this.dirty = true;
    this.opts.onChange();
    void this.flush();
  }

  /** Un envío por vez, siempre con el último estado. */
  private async flush() {
    if (this.sending) return;
    this.sending = true;
    while (this.dirty && this.rev && !this.stopped) {
      this.dirty = false;
      try {
        // Un control que no pudo leer el estado parte de 0: si ya hay uno, el servidor lo devuelve en vez de pisarlo.
        const res = await this.opts.publish({ ...this.body(), base: this.server ? versionOf(this.server) : 0 });
        this.setOnline(true);
        const before = this.server;
        this.server = res.snapshot;
        if (res.ok) continue;
        const stale = Date.now() - res.snapshot.at > RESUME_MS;
        // Nadie cambió lo que se ve (solo la versión del servicio), o es de otro culto: el cambio propio sigue valiendo.
        if (stale || (before && sameState(before.state, res.snapshot.state))) this.dirty = true;
        else {
          this.dirty = false;
          this.adopt(res.snapshot);
        }
      } catch {
        this.dirty = true;
        this.setOnline(false);
        await new Promise((r) => setTimeout(r, this.opts.retryMs ?? RETRY_MS));
      }
    }
    this.sending = false;
    const during = this.during;
    this.during = null;
    if (during && !this.dirty && (!this.server || versionOf(during) > versionOf(this.server))) this.adopt(during);
  }

  private adopt(snapshot: Snapshot) {
    this.server = snapshot;
    // De otro culto: solo sirve para saber de qué versión partir.
    if (Date.now() - snapshot.at > RESUME_MS) return;
    this.started = true;
    this.clearWaiting();
    if (snapshot.rev === this.rev) {
      this.apply(snapshot);
      return;
    }
    // Aplicado a la lista vieja mostraría otra canción: se espera la nueva, pero no para siempre.
    this.waiting = snapshot;
    if (!this.rev) return;
    this.opts.refetch();
    this.waitTimer = setTimeout(() => this.waiting && this.apply(this.waiting), this.opts.settleMs ?? SETTLE_MS);
  }

  private apply(snapshot: Snapshot) {
    this.clearWaiting();
    const prev = this.state;
    const next = clampState(this.items, { ...INITIAL_STATE, ...snapshot.state });
    const playing = (next.videoPlaying && !prev.videoPlaying) || (next.trackPlaying && !prev.trackPlaying) || next.itemIndex !== prev.itemIndex;
    // Un cambio propio que vuelve del servidor no quita el audio de este control.
    if (playing && snapshot.origin !== this.opts.origin) this.mediaHere = false;
    if (next.messageSeq !== prev.messageSeq) this.messageHere = false;
    this.state = next;
    this.opts.onChange();
  }

  private clearWaiting() {
    this.waiting = null;
    clearTimeout(this.waitTimer);
  }

  private setOnline(online: boolean) {
    if (this.online === online) return;
    this.online = online;
    this.opts.onChange();
  }
}
