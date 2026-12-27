import { Injectable, Logger, OnModuleDestroy, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import { Subject } from 'rxjs';
import { LiveStateDto } from './worship.dto';

export interface LiveSnapshot {
  state: LiveStateDto;
  rev: string;
  /** Momento en que lo publicó el control, en milisegundos. */
  at: number;
  /** Crece con cada cambio, también si el estado anterior ya venció: ordena lo que llega a cada pantalla. */
  v: number;
  origin: string | null;
}

/** Aviso de un músico al resto del equipo. No se guarda: solo lo ve quien está conectado. */
export interface TeamMessage {
  id: string;
  userId: string;
  name: string;
  text: string;
  at: number;
}

export type LiveBroadcast = { type: 'state'; snapshot: LiveSnapshot } | { type: 'message'; message: TeamMessage }
  /** Cambió algo preparado (servicio, canción o apariencia): cada pantalla lo vuelve a pedir. */
  | { type: 'changed' }
  | { type: 'screen'; screen: { event?: 'ended' | 'error'; itemIndex?: number } };

const CHANNEL = 'kahal:worship:live:';
const CHURCH_CHANNEL = 'kahal:worship:church:';
const KEY = 'kahal:worship:state:';
/** El último estado de un servicio se guarda medio día: alcanza para cualquier culto. */
const TTL_SECONDS = 12 * 60 * 60;

/**
 * Guarda y reparte un estado solo si parte de la última versión. Va en un script porque Redis lo ejecuta entero:
 * si dos operadores tocan a la vez, uno queda y el otro recibe ese estado, sin que las pantallas se separen.
 * Devuelve [1, nuevo] o [0, vigente].
 */
const PUBLISH_SCRIPT = `
local raw = redis.call('GET', KEYS[1])
local v = 0
if raw then
  local cur = cjson.decode(raw)
  v = cur.v or cur.at
  if ARGV[3] ~= '' and tonumber(ARGV[3]) ~= v and cjson.encode(cur.origin) ~= ARGV[4] then return {0, raw} end
end
local now = tonumber(ARGV[5])
if ARGV[6] ~= '1' or v == 0 then v = math.max(now, v + 1) end
local head = '{"state":' .. ARGV[1] .. ',"rev":' .. ARGV[2] .. ',"origin":' .. ARGV[4]
local snapshot = head .. ',"at":' .. ARGV[5] .. ',"v":' .. string.format('%.0f', v) .. '}'
redis.call('SET', KEYS[1], snapshot, 'EX', ARGV[7])
redis.call('PUBLISH', ARGV[8], '{"type":"state","snapshot":' .. snapshot .. '}')
return {1, snapshot}
`;

/**
 * Reparte el estado en vivo de cada servicio entre los controles, proyectores y músicos conectados. Pasa por Redis, como el chat,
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
      for (const subject of this.rooms.get(channel) ?? []) subject.next(event);
    });
  }

  /** `ready` se cumple cuando Redis ya entrega los cambios: leer antes el estado podría perder uno en el medio. */
  join(serviceId: string, churchId: string) {
    const subject = new Subject<LiveBroadcast>();
    const channels = [CHANNEL + serviceId, CHURCH_CHANNEL + churchId];
    for (const channel of channels) {
      const room = this.rooms.get(channel) ?? new Set();
      this.rooms.set(channel, room.add(subject));
    }
    const ready = this.sub.subscribe(...channels).then(
      () => {},
      (e) => this.logger.warn(`No se pudo escuchar el servicio ${serviceId}: ${e.message}`),
    );
    const leave = () => {
      subject.complete();
      for (const channel of channels) {
        const room = this.rooms.get(channel);
        if (!room?.delete(subject) || room.size) continue;
        this.rooms.delete(channel);
        void this.sub.unsubscribe(channel).catch(() => {});
      }
    };
    return { events: subject.asObservable(), ready, leave };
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

  sendMessage(serviceId: string, message: TeamMessage) {
    return this.broadcast(CHANNEL + serviceId, { type: 'message', message });
  }

  /** Avisa a todas las pantallas abiertas de la iglesia que cambió algo preparado. */
  changed(churchId: string) {
    return this.broadcast(CHURCH_CHANNEL + churchId, { type: 'changed' });
  }

  screen(serviceId: string, screen: { event?: 'ended' | 'error'; itemIndex?: number }) {
    return this.broadcast(CHANNEL + serviceId, { type: 'screen', screen });
  }

  private async broadcast(channel: string, event: LiveBroadcast) {
    try {
      await this.pub.publish(channel, JSON.stringify(event));
    } catch (e) {
      this.logger.warn(`No se pudo repartir un evento de Escenario: ${e instanceof Error ? e.message : e}`);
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

  /** Publica si `base` es la última versión (o no viene). Si no, devuelve el estado vigente con `ok: false`. */
  async publish(serviceId: string, next: { state: LiveStateDto; rev: string; base?: number; origin?: string; beat?: boolean }): Promise<{ ok: boolean; snapshot: LiveSnapshot }> {
    try {
      const [ok, raw] = (await this.pub.eval(
        PUBLISH_SCRIPT,
        1,
        KEY + serviceId,
        JSON.stringify(next.state),
        JSON.stringify(next.rev),
        next.base ?? '',
        JSON.stringify(next.origin ?? null),
        Date.now(),
        next.beat ? '1' : '0',
        TTL_SECONDS,
        CHANNEL + serviceId,
      )) as [number, string];
      return { ok: ok === 1, snapshot: JSON.parse(raw) as LiveSnapshot };
    } catch (e) {
      this.logger.warn(`No se pudo repartir el estado en vivo: ${e instanceof Error ? e.message : e}`);
      // El control lo muestra como "Sin conexión" y reintenta.
      throw new ServiceUnavailableException('No se pudo sincronizar. Reintentando…');
    }
  }

  async onModuleDestroy() {
    for (const room of this.rooms.values()) for (const subject of room) subject.complete();
    this.rooms.clear();
    await Promise.allSettled([this.pub.quit(), this.sub.quit()]);
  }
}
