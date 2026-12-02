import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import { Subject } from 'rxjs';
import { LiveStateDto } from './worship.dto';

export interface LiveSnapshot {
  state: LiveStateDto;
  rev: string;
  /** Momento en que lo publicó el control, en milisegundos. */
  at: number;
}

/** Aviso de un músico al resto del equipo. No se guarda: solo lo ve quien está conectado. */
export interface TeamMessage {
  id: string;
  userId: string;
  name: string;
  text: string;
  at: number;
}

export type LiveBroadcast = { type: 'state'; snapshot: LiveSnapshot } | { type: 'message'; message: TeamMessage };

const CHANNEL = 'kahal:worship:live:';
const KEY = 'kahal:worship:state:';
/** El último estado de un servicio se guarda medio día: alcanza para cualquier culto. */
const TTL_SECONDS = 12 * 60 * 60;

/**
 * Reparte el estado en vivo de cada servicio entre los músicos conectados. Pasa por Redis, como el chat,
 * para que funcione con varias instancias de la API, y guarda el último estado para quien se conecta tarde.
 */
@Injectable()
export class WorshipLiveHub implements OnModuleDestroy {
  private readonly logger = new Logger(WorshipLiveHub.name);
  private readonly pub: Redis;
  private readonly sub: Redis;
  private readonly rooms = new Map<string, Set<Subject<LiveBroadcast>>>();

  constructor(config: ConfigService) {
    const url = config.get<string>('REDIS_URL') ?? 'redis://localhost:6379';
    this.pub = new Redis(url, { maxRetriesPerRequest: 2 });
    this.sub = new Redis(url);
    for (const client of [this.pub, this.sub]) client.on('error', (e) => this.logger.warn(`Redis de Escenario: ${e.message}`));
    this.sub.on('message', (channel: string, raw: string) => {
      let event: LiveBroadcast;
      try {
        event = JSON.parse(raw);
      } catch {
        return;
      }
      for (const subject of this.rooms.get(channel.slice(CHANNEL.length)) ?? []) subject.next(event);
    });
  }

  join(serviceId: string) {
    const subject = new Subject<LiveBroadcast>();
    let room = this.rooms.get(serviceId);
    if (!room) {
      room = new Set();
      this.rooms.set(serviceId, room);
      void this.sub.subscribe(CHANNEL + serviceId).catch((e) => this.logger.warn(`No se pudo escuchar el servicio ${serviceId}: ${e.message}`));
    }
    room.add(subject);
    const leave = () => {
      subject.complete();
      const current = this.rooms.get(serviceId);
      if (!current) return;
      current.delete(subject);
      if (current.size === 0) {
        this.rooms.delete(serviceId);
        void this.sub.unsubscribe(CHANNEL + serviceId).catch(() => {});
      }
    };
    return { events: subject.asObservable(), leave };
  }

  async current(serviceId: string): Promise<LiveSnapshot | null> {
    try {
      const raw = await this.pub.get(KEY + serviceId);
      return raw ? (JSON.parse(raw) as LiveSnapshot) : null;
    } catch {
      return null;
    }
  }

  /** Servicios con un estado publicado hace menos de `withinMs`: están en vivo. */
  async liveIds(serviceIds: string[], withinMs: number) {
    if (!serviceIds.length) return new Set<string>();
    try {
      const raws = await this.pub.mget(...serviceIds.map((id) => KEY + id));
      const now = Date.now();
      return new Set(serviceIds.filter((_, i) => raws[i] && now - (JSON.parse(raws[i]!) as LiveSnapshot).at < withinMs));
    } catch {
      return new Set<string>();
    }
  }

  async sendMessage(serviceId: string, message: TeamMessage) {
    try {
      await this.pub.publish(CHANNEL + serviceId, JSON.stringify({ type: 'message', message } satisfies LiveBroadcast));
    } catch (e) {
      this.logger.warn(`No se pudo repartir un aviso del equipo: ${e instanceof Error ? e.message : e}`);
    }
  }

  /** Límite de avisos por persona, contado en Redis. */
  async allow(userId: string, limit: number, windowSeconds: number) {
    try {
      const key = `kahal:worship:rate:${userId}`;
      const [[, count]] = (await this.pub.multi().incr(key).expire(key, windowSeconds, 'NX').exec()) as [[Error | null, number]];
      return count <= limit;
    } catch {
      return true;
    }
  }

  async publish(serviceId: string, snapshot: LiveSnapshot) {
    try {
      await this.pub
        .multi()
        .set(KEY + serviceId, JSON.stringify(snapshot), 'EX', TTL_SECONDS)
        .publish(CHANNEL + serviceId, JSON.stringify({ type: 'state', snapshot } satisfies LiveBroadcast))
        .exec();
    } catch (e) {
      this.logger.warn(`No se pudo repartir el estado en vivo: ${e instanceof Error ? e.message : e}`);
    }
  }

  async onModuleDestroy() {
    for (const room of this.rooms.values()) for (const subject of room) subject.complete();
    this.rooms.clear();
    await Promise.allSettled([this.pub.quit(), this.sub.quit()]);
  }
}
