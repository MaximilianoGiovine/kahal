import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, WorshipItemKind, WorshipMediaPurpose, WorshipMediaStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { WorshipLibraryService, MEDIA_SELECT, mediaView } from './worship-library.service';
import { SERVICE_MAX_ITEMS, ServiceDto, ServiceSongDto, ServiceUpdateDto } from './worship.dto';

const ITEMS_SELECT = {
  orderBy: { position: 'asc' },
  select: {
    id: true,
    kind: true,
    song: { select: { id: true, title: true, author: true, key: true, text: true, updatedAt: true, track: { select: MEDIA_SELECT } } },
    media: { select: MEDIA_SELECT },
  },
} satisfies Prisma.WorshipService$itemsArgs;

type ItemRow = Prisma.WorshipServiceItemGetPayload<{ select: (typeof ITEMS_SELECT)['select'] }>;

/** Elemento del servicio tal como lo usa la web: la canción completa o el video. */
function itemView(row: ItemRow) {
  if (row.kind === WorshipItemKind.SONG && row.song) {
    const { track, ...song } = row.song;
    return { id: row.id, kind: 'song' as const, song: { ...song, track: track && mediaView(track) } };
  }
  if (row.kind === WorshipItemKind.VIDEO && row.media) return { id: row.id, kind: 'video' as const, media: mediaView(row.media) };
  if (row.kind === WorshipItemKind.SLIDES && row.media) return { id: row.id, kind: 'slides' as const, media: mediaView(row.media) };
  return null;
}

/**
 * Servicios de Escenario: el orden de canciones y videos de cada culto, y el paquete que usan el control,
 * la proyección y la vista de músicos.
 */
@Injectable()
export class WorshipServicesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly library: WorshipLibraryService,
  ) {}

  async list(churchId: string) {
    const rows = await this.prisma.worshipService.findMany({
      where: { churchId },
      select: { id: true, name: true, date: true, updatedAt: true, _count: { select: { items: true } } },
      orderBy: [{ date: { sort: 'desc', nulls: 'first' } }, { createdAt: 'desc' }],
    });
    return rows.map(({ _count, ...s }) => ({ ...s, itemCount: _count.items }));
  }

  async create(churchId: string, dto: ServiceDto) {
    const service = await this.prisma.worshipService.create({ data: { churchId, name: dto.name.trim(), date: dto.date ? new Date(dto.date) : null }, select: { id: true } });
    return this.get(churchId, service.id);
  }

  async get(churchId: string, id: string) {
    const service = await this.prisma.worshipService.findFirst({
      where: { id, churchId },
      select: { id: true, name: true, date: true, updatedAt: true, items: ITEMS_SELECT },
    });
    if (!service) throw new NotFoundException('Servicio no encontrado');
    return { ...service, items: service.items.map(itemView).filter((i) => !!i) };
  }

  async update(churchId: string, id: string, dto: ServiceUpdateDto) {
    await this.assertService(churchId, id);
    const ops: Prisma.PrismaPromise<unknown>[] = [];
    if (dto.items) {
      const songIds = dto.items.filter((i) => i.kind === 'song').map((i) => i.songId ?? '');
      const mediaIds = dto.items.filter((i) => i.kind === 'video').map((i) => i.mediaId ?? '');
      const deckIds = dto.items.filter((i) => i.kind === 'slides').map((i) => i.mediaId ?? '');
      const [songs, videos, decks] = await Promise.all([
        this.prisma.worshipSong.count({ where: { churchId, id: { in: [...new Set(songIds)] } } }),
        this.prisma.worshipMedia.count({ where: { churchId, purpose: WorshipMediaPurpose.SERVICE_VIDEO, status: WorshipMediaStatus.READY, id: { in: [...new Set(mediaIds)] } } }),
        this.prisma.worshipMedia.count({ where: { churchId, purpose: WorshipMediaPurpose.PRESENTATION, status: { not: WorshipMediaStatus.UPLOADING }, id: { in: [...new Set(deckIds)] } } }),
      ]);
      if (songs !== new Set(songIds).size || videos !== new Set(mediaIds).size || decks !== new Set(deckIds).size) {
        throw new BadRequestException('Hay canciones, videos o presentaciones que ya no existen. Recarga la página.');
      }
      ops.push(
        this.prisma.worshipServiceItem.deleteMany({ where: { serviceId: id } }),
        this.prisma.worshipServiceItem.createMany({
          data: dto.items.map((item, position) => ({
            serviceId: id,
            position,
            kind: item.kind === 'song' ? WorshipItemKind.SONG : item.kind === 'video' ? WorshipItemKind.VIDEO : WorshipItemKind.SLIDES,
            songId: item.kind === 'song' ? item.songId : null,
            mediaId: item.kind === 'song' ? null : item.mediaId,
          })),
        }),
      );
    }
    // Siempre se actualiza: `updatedAt` es la versión que siguen los músicos.
    ops.push(
      this.prisma.worshipService.update({
        where: { id },
        data: {
          ...(dto.name !== undefined && { name: dto.name.trim() }),
          ...(dto.date !== undefined && { date: dto.date ? new Date(dto.date) : null }),
          updatedAt: new Date(),
        },
      }),
    );
    await this.prisma.$transaction(ops);
    return this.get(churchId, id);
  }

  /**
   * Agrega una canción con el culto en marcha. No recrea los demás elementos: el control los sigue por su id,
   * así lo que está en pantalla no cambia. Devuelve el paquete nuevo para que el control no tenga que pedirlo.
   */
  async addSong(churchId: string, id: string, dto: ServiceSongDto) {
    const itemId = await this.prisma.$transaction(async (tx) => {
      // Actualizar primero bloquea el servicio: dos agregados a la vez no quedan en la misma posición.
      const { count } = await tx.worshipService.updateMany({ where: { id, churchId }, data: { updatedAt: new Date() } });
      if (!count) throw new NotFoundException('Servicio no encontrado');
      if (!(await tx.worshipSong.count({ where: { id: dto.songId, churchId } }))) throw new NotFoundException('Canción no encontrada');
      const items = await tx.worshipServiceItem.findMany({ where: { serviceId: id }, select: { id: true, position: true }, orderBy: { position: 'asc' } });
      if (items.length >= SERVICE_MAX_ITEMS) throw new BadRequestException(`Un servicio admite hasta ${SERVICE_MAX_ITEMS} elementos`);
      const after = items.find((i) => i.id === dto.afterItemId) ?? items.at(-1);
      const position = after ? after.position + 1 : 0;
      await tx.worshipServiceItem.updateMany({ where: { serviceId: id, position: { gte: position } }, data: { position: { increment: 1 } } });
      const item = await tx.worshipServiceItem.create({ data: { serviceId: id, position, kind: WorshipItemKind.SONG, songId: dto.songId }, select: { id: true } });
      return item.id;
    });
    return { itemId, bundle: await this.bundle(churchId, id) };
  }

  async duplicate(churchId: string, id: string) {
    const source = await this.prisma.worshipService.findFirst({
      where: { id, churchId },
      select: { name: true, items: { orderBy: { position: 'asc' }, select: { position: true, kind: true, songId: true, mediaId: true } } },
    });
    if (!source) throw new NotFoundException('Servicio no encontrado');
    const copy = await this.prisma.worshipService.create({
      data: { churchId, name: `${source.name} (copia)`.slice(0, 120), items: { create: source.items } },
      select: { id: true },
    });
    return this.get(churchId, copy.id);
  }

  async remove(churchId: string, id: string) {
    await this.assertService(churchId, id);
    await this.prisma.worshipService.delete({ where: { id } });
    return { ok: true };
  }

  /**
   * Todo lo que hace falta para el culto: el servicio con sus canciones y videos, y la apariencia.
   * `rev` cambia si cambia cualquiera de esas partes: el control la publica y los músicos recargan al verla distinta.
   */
  async bundle(churchId: string, id: string) {
    const [service, appearance] = await Promise.all([this.get(churchId, id), this.library.appearance(churchId)]);
    // Una presentación que termina de convertirse también cambia la versión.
    const stamps = [service.updatedAt, appearance.updatedAt, ...service.items.map((i) => (i.kind === 'song' ? i.song.updatedAt : i.media.updatedAt))]
      .filter((d): d is Date => !!d)
      .map((d) => d.getTime());
    return { service, appearance, rev: `${service.id}:${Math.max(...stamps)}:${service.items.length}` };
  }

  async assertService(churchId: string, id: string) {
    const found = await this.prisma.worshipService.count({ where: { id, churchId } });
    if (!found) throw new NotFoundException('Servicio no encontrado');
  }
}
