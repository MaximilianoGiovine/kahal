import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Prisma, WorshipMediaKind, WorshipMediaPurpose, WorshipMediaStatus } from '@prisma/client';
import { randomUUID } from 'crypto';
import { promises as fs } from 'fs';
import * as mammoth from 'mammoth';
import { PDFParse } from 'pdf-parse';
import { StorageService } from '../files/storage.service';
import { PrismaService } from '../prisma/prisma.service';
import { WorshipSlidesService, slidesPrefix } from './worship-slides.service';
import { AppearanceDto, BACKGROUNDS, MediaPurposeParam, SongDto } from './worship.dto';

/** Formatos que reproduce cualquier navegador actual, por tipo de archivo. */
export const MEDIA_MIME: Record<string, { kind: WorshipMediaKind; ext: string }> = {
  'video/mp4': { kind: 'VIDEO', ext: 'mp4' },
  'video/webm': { kind: 'VIDEO', ext: 'webm' },
  'video/quicktime': { kind: 'VIDEO', ext: 'mov' },
  'video/ogg': { kind: 'VIDEO', ext: 'ogv' },
  'audio/mpeg': { kind: 'AUDIO', ext: 'mp3' },
  'audio/mp3': { kind: 'AUDIO', ext: 'mp3' },
  'audio/wav': { kind: 'AUDIO', ext: 'wav' },
  'audio/x-wav': { kind: 'AUDIO', ext: 'wav' },
  'audio/wave': { kind: 'AUDIO', ext: 'wav' },
  'audio/ogg': { kind: 'AUDIO', ext: 'ogg' },
  'audio/mp4': { kind: 'AUDIO', ext: 'm4a' },
  'audio/x-m4a': { kind: 'AUDIO', ext: 'm4a' },
  'audio/aac': { kind: 'AUDIO', ext: 'aac' },
  'audio/flac': { kind: 'AUDIO', ext: 'flac' },
  'image/jpeg': { kind: 'IMAGE', ext: 'jpg' },
  'image/png': { kind: 'IMAGE', ext: 'png' },
  'image/webp': { kind: 'IMAGE', ext: 'webp' },
  'image/gif': { kind: 'IMAGE', ext: 'gif' },
  'image/svg+xml': { kind: 'IMAGE', ext: 'svg' },
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': { kind: 'DOCUMENT', ext: 'pptx' },
  'application/vnd.openxmlformats-officedocument.presentationml.slideshow': { kind: 'DOCUMENT', ext: 'ppsx' },
  'application/vnd.ms-powerpoint': { kind: 'DOCUMENT', ext: 'ppt' },
  'application/vnd.oasis.opendocument.presentation': { kind: 'DOCUMENT', ext: 'odp' },
  'application/pdf': { kind: 'DOCUMENT', ext: 'pdf' },
};

/** Algunos navegadores mandan las presentaciones sin tipo o como binario genérico: se reconocen por la extensión. */
const EXT_MIME: Record<string, string> = {
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  ppsx: 'application/vnd.openxmlformats-officedocument.presentationml.slideshow',
  ppt: 'application/vnd.ms-powerpoint',
  pps: 'application/vnd.ms-powerpoint',
  odp: 'application/vnd.oasis.opendocument.presentation',
  pdf: 'application/pdf',
};

function resolveMime(mime: string, filename: string) {
  if (MEDIA_MIME[mime]) return mime;
  const ext = filename.split('.').pop()?.toLowerCase() ?? '';
  return EXT_MIME[ext] ?? mime;
}

const mediaName = (filename: string) => (filename.replace(/\.[^.]+$/, '').trim() || 'Archivo').slice(0, 160);

/** Una subida directa que no se confirmó en un día se da por abandonada. */
const ABANDONED_UPLOAD_MS = 24 * 60 * 60 * 1000;

/** Lo que todavía se está subiendo no aparece en ninguna lista ni se puede usar. */
const USABLE = { status: { not: WorshipMediaStatus.UPLOADING } } satisfies Prisma.WorshipMediaWhereInput;

/** Qué tipo de archivo admite cada uso, con su tamaño máximo. */
const PURPOSE_RULES: Record<MediaPurposeParam, { kinds: WorshipMediaKind[]; maxMb: number; error: string }> = {
  SERVICE_VIDEO: { kinds: ['VIDEO'], maxMb: 500, error: 'Este video no se puede usar. Prueba con MP4 o WebM.' },
  TRACK: { kinds: ['AUDIO'], maxMb: 60, error: 'Esta pista no se puede usar. Prueba con MP3 o WAV.' },
  BACKGROUND: { kinds: ['IMAGE', 'VIDEO'], maxMb: 200, error: 'Usa una imagen (JPG, PNG o WEBP) o un video (MP4 o WebM).' },
  LOGO: { kinds: ['IMAGE'], maxMb: 10, error: 'Usa una imagen PNG, SVG o JPG.' },
  PRESENTATION: { kinds: ['DOCUMENT'], maxMb: 200, error: 'Sube una presentación de PowerPoint (.pptx o .ppt), de Impress (.odp) o un PDF.' },
};

/** Tamaño máximo de cualquier subida de Escenario (el del video). Caddy admite lo mismo en esa ruta. */
export const MEDIA_MAX_BYTES = 500 * 1024 * 1024;

const SONG_LIST_SELECT = {
  id: true,
  title: true,
  author: true,
  key: true,
  text: true,
  updatedAt: true,
  trackId: true,
} satisfies Prisma.WorshipSongSelect;

export const MEDIA_SELECT = {
  id: true,
  kind: true,
  purpose: true,
  name: true,
  mime: true,
  size: true,
  status: true,
  pageCount: true,
  error: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.WorshipMediaSelect;
type MediaRow = Prisma.WorshipMediaGetPayload<{ select: typeof MEDIA_SELECT }>;

export const mediaUrl = (id: string) => `/api/worship/media/${id}/file`;
export const mediaView = (m: MediaRow) => ({ ...m, url: mediaUrl(m.id) });

/**
 * Biblioteca de Escenario: canciones, archivos (videos, pistas, fondos y logo) y la apariencia de la proyección.
 */
@Injectable()
export class WorshipLibraryService {
  private readonly logger = new Logger(WorshipLibraryService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly slides: WorshipSlidesService,
  ) {}

  // Canciones

  async songs(churchId: string, q?: string) {
    const term = q?.trim();
    const rows = await this.prisma.worshipSong.findMany({
      where: {
        churchId,
        ...(term && { OR: [{ title: { contains: term, mode: 'insensitive' } }, { author: { contains: term, mode: 'insensitive' } }, { text: { contains: term, mode: 'insensitive' } }] }),
      },
      select: SONG_LIST_SELECT,
      orderBy: { title: 'asc' },
    });
    // La lista no lleva el texto completo: solo la primera línea de letra, para reconocerla.
    return rows.map(({ text, trackId, ...s }) => ({ ...s, hasTrack: !!trackId, firstLine: firstLyric(text) }));
  }

  async song(churchId: string, id: string) {
    const song = await this.prisma.worshipSong.findFirst({
      where: { id, churchId },
      select: { id: true, title: true, author: true, key: true, text: true, createdAt: true, updatedAt: true, track: { select: MEDIA_SELECT } },
    });
    if (!song) throw new NotFoundException('Canción no encontrada');
    return { ...song, track: song.track && mediaView(song.track) };
  }

  async createSong(churchId: string, dto: SongDto) {
    const data = await this.songData(churchId, dto);
    const { id } = await this.prisma.worshipSong.create({ data: { churchId, ...data }, select: { id: true } });
    return this.song(churchId, id);
  }

  async updateSong(churchId: string, id: string, dto: SongDto) {
    const current = await this.prisma.worshipSong.findFirst({ where: { id, churchId }, select: { trackId: true } });
    if (!current) throw new NotFoundException('Canción no encontrada');
    const data = await this.songData(churchId, dto);
    await this.prisma.worshipSong.update({ where: { id }, data });
    // La pista es de la canción: si se quitó o se reemplazó, el archivo anterior se borra.
    if (dto.trackId !== undefined && current.trackId && current.trackId !== dto.trackId) await this.deleteMediaFile(churchId, current.trackId);
    return this.song(churchId, id);
  }

  async removeSong(churchId: string, id: string) {
    const song = await this.prisma.worshipSong.findFirst({ where: { id, churchId }, select: { trackId: true } });
    if (!song) throw new NotFoundException('Canción no encontrada');
    await this.prisma.worshipSong.delete({ where: { id } });
    if (song.trackId) await this.deleteMediaFile(churchId, song.trackId);
    return { ok: true };
  }

  async importSongs(churchId: string, songs: SongDto[]) {
    if (!songs.length) throw new BadRequestException('No hay canciones para importar');
    const data = songs.map((s) => ({ churchId, title: s.title.trim(), author: s.author?.trim() || null, key: s.key, text: s.text.trim() }));
    if (data.some((s) => !s.text)) throw new BadRequestException('Hay canciones sin letra');
    const created = await this.prisma.worshipSong.createManyAndReturn({ data, select: { id: true, title: true } });
    return { created };
  }

  private async songData(churchId: string, dto: SongDto) {
    const text = dto.text.trim();
    if (!text) throw new BadRequestException('Escribe al menos una parte con letra antes de guardar.');
    if (dto.trackId) await this.assertMedia(churchId, dto.trackId, WorshipMediaPurpose.TRACK);
    return {
      title: dto.title.trim(),
      author: dto.author?.trim() || null,
      key: dto.key,
      text,
      ...(dto.trackId !== undefined && { trackId: dto.trackId || null }),
    };
  }

  /** Texto de un Word o un PDF para el importador, que lo interpreta en el navegador. */
  async extractText(file: Express.Multer.File) {
    const name = file.originalname.toLowerCase();
    if (name.endsWith('.docx')) return { text: await docxText(file.buffer) };
    if (name.endsWith('.pdf')) return { text: await pdfText(file.buffer) };
    throw new BadRequestException('Formato no soportado: sube un archivo de texto, ChordPro, OpenSong, Word o PDF');
  }

  // Archivos

  async media(churchId: string, purpose?: MediaPurposeParam) {
    const rows = await this.prisma.worshipMedia.findMany({ where: { churchId, ...USABLE, ...(purpose && { purpose }) }, select: MEDIA_SELECT, orderBy: { createdAt: 'desc' } });
    return rows.map(mediaView);
  }

  /** Valida tipo y tamaño de un archivo para un uso, y arma dónde se guarda. */
  private async checkUpload(churchId: string, purpose: MediaPurposeParam, rawMime: string, filename: string, size: number) {
    const mime = resolveMime(rawMime, filename);
    const type = MEDIA_MIME[mime];
    const rules = PURPOSE_RULES[purpose];
    if (!type || !rules.kinds.includes(type.kind)) throw new BadRequestException(rules.error);
    if (size > rules.maxMb * 1024 * 1024) throw new BadRequestException(`El archivo supera los ${rules.maxMb} MB`);
    if (size <= 0) throw new BadRequestException('El archivo está vacío');
    if (purpose === 'PRESENTATION' && type.ext !== 'pdf' && !(await this.slides.canConvertOffice())) {
      throw new BadRequestException('Este servidor no puede convertir PowerPoint. Exporta la presentación como PDF y súbela.');
    }
    return { mime, kind: type.kind, storageKey: `${churchId}/worship/${randomUUID()}.${type.ext}`, name: mediaName(filename) };
  }

  /** Listo para usar, o a convertir si es una presentación (sigue en segundo plano; la web consulta el estado). */
  private async finish(mediaId: string, purpose: MediaPurposeParam | WorshipMediaPurpose) {
    const presentation = purpose === 'PRESENTATION';
    const media = await this.prisma.worshipMedia.update({
      where: { id: mediaId },
      data: { status: presentation ? WorshipMediaStatus.PROCESSING : WorshipMediaStatus.READY },
      select: MEDIA_SELECT,
    });
    if (presentation) this.slides.enqueue(media.id);
    return mediaView(media);
  }

  /** Subida a través del servidor (almacenamiento local). */
  async upload(churchId: string, purpose: MediaPurposeParam, file: Express.Multer.File) {
    try {
      const target = await this.checkUpload(churchId, purpose, file.mimetype, file.originalname, file.size);
      await this.storage.putFile(target.storageKey, file.path, target.mime);
      const media = await this.prisma.worshipMedia.create({
        data: { churchId, purpose, kind: target.kind, name: target.name, storageKey: target.storageKey, mime: target.mime, size: file.size, status: WorshipMediaStatus.UPLOADING },
        select: { id: true },
      });
      return this.finish(media.id, purpose);
    } finally {
      await fs.rm(file.path, { force: true }).catch(() => undefined);
    }
  }

  /**
   * Primer paso de una subida directa al bucket (S3/R2): valida el archivo y devuelve una URL firmada para que el
   * navegador lo suba sin pasar por el servidor. Con almacenamiento local responde `direct: false` y la web usa `upload`.
   */
  async startUpload(churchId: string, purpose: MediaPurposeParam, filename: string, rawMime: string, size: number) {
    if (!this.storage.direct) return { direct: false as const };
    const target = await this.checkUpload(churchId, purpose, rawMime, filename, size);
    const media = await this.prisma.worshipMedia.create({
      data: { churchId, purpose, kind: target.kind, name: target.name, storageKey: target.storageKey, mime: target.mime, size, status: WorshipMediaStatus.UPLOADING },
      select: { id: true },
    });
    return { direct: true as const, mediaId: media.id, url: await this.storage.uploadUrl(target.storageKey, target.mime, size), contentType: target.mime };
  }

  /** Segundo paso: el navegador terminó de subir. Se comprueba que el archivo esté en el bucket. */
  async completeUpload(churchId: string, id: string) {
    const media = await this.prisma.worshipMedia.findFirst({ where: { id, churchId, status: WorshipMediaStatus.UPLOADING }, select: { storageKey: true, size: true, purpose: true } });
    if (!media) throw new NotFoundException('Subida no encontrada');
    const size = await this.storage.size(media.storageKey);
    if (size === null) throw new BadRequestException('El archivo no llegó al almacenamiento. Prueba subirlo de nuevo.');
    if (size !== media.size) await this.prisma.worshipMedia.update({ where: { id }, data: { size } });
    return this.finish(id, media.purpose);
  }

  /** Borra las subidas directas que nunca se confirmaron (se cerró la pestaña, se cortó la conexión). */
  @Cron(CronExpression.EVERY_HOUR)
  async sweepAbandonedUploads() {
    const stale = await this.prisma.worshipMedia.findMany({
      where: { status: WorshipMediaStatus.UPLOADING, createdAt: { lt: new Date(Date.now() - ABANDONED_UPLOAD_MS) } },
      select: { id: true, churchId: true },
    });
    for (const m of stale) await this.deleteMediaFile(m.churchId, m.id).catch(() => undefined);
  }

  async renameMedia(churchId: string, id: string, name: string) {
    await this.assertMedia(churchId, id);
    const media = await this.prisma.worshipMedia.update({ where: { id }, data: { name: name.trim().slice(0, 160) || 'Archivo' }, select: MEDIA_SELECT });
    return mediaView(media);
  }

  async removeMedia(churchId: string, id: string) {
    await this.assertMedia(churchId, id);
    // Si era el fondo elegido, la proyección vuelve al predefinido.
    await this.prisma.worshipAppearance.updateMany({ where: { churchId, background: `media:${id}` }, data: { background: BACKGROUNDS[0] } });
    await this.deleteMediaFile(churchId, id);
    return { ok: true };
  }

  /** Vuelve a intentar la conversión de una presentación que falló. */
  async retrySlides(churchId: string, id: string) {
    const updated = await this.prisma.worshipMedia.updateMany({
      where: { id, churchId, purpose: WorshipMediaPurpose.PRESENTATION, status: WorshipMediaStatus.FAILED },
      data: { status: WorshipMediaStatus.PROCESSING, error: null },
    });
    if (!updated.count) throw new BadRequestException('Esta presentación no se puede reintentar');
    this.slides.enqueue(id);
    const media = await this.prisma.worshipMedia.findUniqueOrThrow({ where: { id }, select: MEDIA_SELECT });
    return mediaView(media);
  }

  /** Imagen de una diapositiva (empieza en 1). */
  async slideFile(id: string, n: number) {
    const media = await this.prisma.worshipMedia.findUnique({ where: { id }, select: { churchId: true, status: true, pageCount: true, slideExt: true } });
    if (!media || media.status !== WorshipMediaStatus.READY || !media.pageCount || !media.slideExt || n < 1 || n > media.pageCount) throw new NotFoundException('Diapositiva no encontrada');
    return { churchId: media.churchId, key: `${slidesPrefix(media.churchId, id)}${n}.${media.slideExt}`, mime: media.slideExt === 'png' ? 'image/png' : 'image/jpeg' };
  }

  /** Archivo para reproducir. Solo lo ve quien es de la iglesia y tiene acceso a Escenario. */
  async mediaFile(id: string) {
    const media = await this.prisma.worshipMedia.findUnique({ where: { id }, select: { churchId: true, storageKey: true, mime: true, size: true, name: true, status: true } });
    if (!media || media.status === WorshipMediaStatus.UPLOADING) throw new NotFoundException('Archivo no encontrado');
    return media;
  }

  private async assertMedia(churchId: string, id: string, purpose?: WorshipMediaPurpose) {
    const media = await this.prisma.worshipMedia.findFirst({ where: { id, churchId, ...USABLE, ...(purpose && { purpose }) }, select: { id: true } });
    if (!media) throw new BadRequestException('Archivo no encontrado');
  }

  private async deleteMediaFile(churchId: string, id: string) {
    const media = await this.prisma.worshipMedia.findFirst({ where: { id, churchId }, select: { storageKey: true, purpose: true } });
    if (!media) return;
    await this.prisma.worshipMedia.delete({ where: { id } });
    await this.storage.delete(media.storageKey).catch((e) => this.logger.warn(`No se pudo borrar ${media.storageKey}: ${e instanceof Error ? e.message : e}`));
    if (media.purpose === WorshipMediaPurpose.PRESENTATION) await this.storage.deletePrefix(slidesPrefix(churchId, id)).catch(() => undefined);
  }

  // Avisos rápidos del equipo

  static readonly DEFAULT_QUICK_MESSAGES = ['Repetir coro', 'Una vez más', 'Subir medio tono', 'Más suave', 'Más fuerte', 'Final'];

  async quickMessages(churchId: string, userId: string) {
    const row = await this.prisma.worshipQuickMessages.findUnique({ where: { userId_churchId: { userId, churchId } }, select: { messages: true } });
    return { messages: row?.messages ?? WorshipLibraryService.DEFAULT_QUICK_MESSAGES };
  }

  async saveQuickMessages(churchId: string, userId: string, messages: string[]) {
    const clean = [...new Set(messages.map((m) => m.trim()).filter(Boolean))].slice(0, 12);
    await this.prisma.worshipQuickMessages.upsert({ where: { userId_churchId: { userId, churchId } }, create: { userId, churchId, messages: clean }, update: { messages: clean } });
    return { messages: clean };
  }

  /** Nombre con el que firma sus avisos: el nombre de pila y la inicial del apellido. */
  async displayName(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { firstName: true, lastName: true } });
    if (!user) return 'Equipo';
    return `${user.firstName}${user.lastName ? ` ${user.lastName[0]}.` : ''}`.trim();
  }

  // Apariencia

  async appearance(churchId: string) {
    const [look, church] = await Promise.all([
      this.prisma.worshipAppearance.findUnique({ where: { churchId }, select: { background: true, churchName: true, updatedAt: true, logo: { select: MEDIA_SELECT } } }),
      this.prisma.church.findUniqueOrThrow({ where: { id: churchId }, select: { name: true, logoKey: true } }),
    ]);
    const background = look?.background ?? BACKGROUNDS[0];
    let backgroundMedia = null;
    if (background.startsWith('media:')) {
      const media = await this.prisma.worshipMedia.findFirst({ where: { id: background.slice(6), churchId }, select: MEDIA_SELECT });
      backgroundMedia = media && mediaView(media);
    }
    return {
      background: backgroundMedia || !background.startsWith('media:') ? background : BACKGROUNDS[0],
      backgroundMedia,
      // Sin nombre propio se usa el de la iglesia; una cadena vacía oculta el nombre.
      churchName: look ? (look.churchName ?? '') : church.name,
      logo: look?.logo ? mediaView(look.logo) : null,
      /** Logo de la iglesia en Kahal, para usarlo si no se subió uno propio. */
      churchLogoUrl: church.logoKey ? `/api/files/${church.logoKey}` : null,
      updatedAt: look?.updatedAt ?? null,
    };
  }

  async updateAppearance(churchId: string, dto: AppearanceDto) {
    if (dto.background !== undefined) {
      if (dto.background.startsWith('media:')) await this.assertMedia(churchId, dto.background.slice(6), WorshipMediaPurpose.BACKGROUND);
      else if (!(BACKGROUNDS as readonly string[]).includes(dto.background)) throw new BadRequestException('Fondo inválido');
    }
    if (dto.logoId) await this.assertMedia(churchId, dto.logoId, WorshipMediaPurpose.LOGO);
    const church = await this.prisma.church.findUniqueOrThrow({ where: { id: churchId }, select: { name: true } });
    const previous = await this.prisma.worshipAppearance.findUnique({ where: { churchId }, select: { logoId: true } });
    const data = {
      ...(dto.background !== undefined && { background: dto.background }),
      ...(dto.churchName !== undefined && { churchName: dto.churchName?.trim() ?? '' }),
      ...(dto.logoId !== undefined && { logoId: dto.logoId || null }),
    };
    await this.prisma.worshipAppearance.upsert({ where: { churchId }, create: { churchId, churchName: church.name, ...data }, update: data });
    // El logo anterior ya no se usa en ningún lado: se borra.
    if (dto.logoId !== undefined && previous?.logoId && previous.logoId !== dto.logoId) await this.deleteMediaFile(churchId, previous.logoId);
    return this.appearance(churchId);
  }
}

/** Primera línea con letra (sin acordes ni encabezados), para la lista de canciones. */
function firstLyric(text: string) {
  const heading = /^(intro|verso|pre-?coro|coro|puente|interludio|final|tag)\s*(\d+)?\s*:?\s*$/i;
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\[[^\]]*\]/g, '').replace(/\s+/g, ' ').trim();
    if (line && !heading.test(line)) return line.slice(0, 120);
  }
  return '';
}

const decode = (s: string) =>
  s
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');

/** Un párrafo de Word por línea, con los espacios tal cual: así se conserva la columna de los acordes. */
async function docxText(buffer: Buffer) {
  let html: string;
  try {
    html = (await mammoth.convertToHtml({ buffer }, { ignoreEmptyParagraphs: false })).value;
  } catch {
    throw new BadRequestException('No se pudo leer el documento de Word');
  }
  const lines = html
    .replace(/<br\s*\/?>/gi, '\n')
    .split(/<\/(?:p|h[1-6]|li)>/i)
    .map((p) => decode(p.replace(/<[^>]+>/g, '')));
  const text = lines.join('\n').trim();
  if (!text) throw new BadRequestException('El documento no tiene texto para importar');
  return text;
}

async function pdfText(buffer: Buffer) {
  const parser = new PDFParse({ data: buffer });
  try {
    const text = (await parser.getText()).pages.map((p) => p.text).join('\n\n').trim();
    if (!text) throw new BadRequestException('El PDF no tiene texto seleccionable (puede ser una imagen escaneada)');
    return text;
  } catch (e) {
    if (e instanceof BadRequestException) throw e;
    throw new BadRequestException('No se pudo leer el PDF');
  } finally {
    await parser.destroy().catch(() => undefined);
  }
}
