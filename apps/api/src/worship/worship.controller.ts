import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  HttpException,
  HttpStatus,
  MessageEvent,
  Param,
  ParseFilePipeBuilder,
  ParseIntPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
  Sse,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import { Permission } from '@prisma/client';
import { Request, Response } from 'express';
import { diskStorage } from 'multer';
import { tmpdir } from 'os';
import { concat, from, interval, map, merge, Observable, of, filter, finalize, switchMap } from 'rxjs';
import { AuthUser, can } from '../common/auth-user';
import { ChurchId, CurrentUser, RequirePermissions } from '../common/decorators';
import { StorageService } from '../files/storage.service';
import { WorshipLibraryService, MEDIA_MAX_BYTES } from './worship-library.service';
import { WorshipLiveHub } from './worship-live.hub';
import { WorshipServicesService } from './worship-services.service';
import { AppearanceDto, UploadStartDto, LiveSnapshotDto, MediaQuery, MediaUploadQuery, QuickMessagesDto, ScreenDto, ServiceDto, ServiceSongDto, ServiceUpdateDto, SongDto, SongImportDto, SongsQuery, TeamMessageDto } from './worship.dto';
import { randomUUID } from 'crypto';

/**
 * Redirige al archivo en el bucket. La URL firmada es la misma durante una hora, así que el navegador puede
 * reutilizar la redirección unos minutos sin volver a preguntar.
 */
function redirectTo(res: Response, url: string) {
  res.setHeader('Cache-Control', 'private, max-age=300');
  return res.redirect(302, url);
}

/** Evita que un proxy o la tablet corten la conexión por inactividad. */
const PING_MS = 25_000;

/**
 * Escenario: canciones, servicios, archivos y apariencia de la proyección, y el canal en vivo para los músicos.
 * Ver y avisar al equipo: WORSHIP_VIEW (músicos). Manejar la proyección en vivo: WORSHIP_OPERATE.
 * Agregar, quitar o modificar servicios, canciones, archivos y apariencia: WORSHIP_MANAGE.
 */
@RequirePermissions(Permission.WORSHIP_VIEW, Permission.WORSHIP_OPERATE, Permission.WORSHIP_MANAGE)
@Controller('worship')
export class WorshipController {
  constructor(
    private readonly library: WorshipLibraryService,
    private readonly services: WorshipServicesService,
    private readonly live: WorshipLiveHub,
    private readonly storage: StorageService,
  ) {}

  /** Cuando el cambio queda guardado, avisa a las pantallas abiertas para que lo tomen sin recargar. */
  private async announce<T>(churchId: string, change: Promise<T>): Promise<T> {
    const result = await change;
    await this.live.changed(churchId);
    return result;
  }

  // Canciones

  @Get('songs')
  songs(@ChurchId() churchId: string, @Query() q: SongsQuery) {
    return this.library.songs(churchId, q.q);
  }

  @Get('songs/:id')
  song(@ChurchId() churchId: string, @Param('id') id: string) {
    return this.library.song(churchId, id);
  }

  @RequirePermissions(Permission.WORSHIP_MANAGE)
  @Post('songs')
  createSong(@ChurchId() churchId: string, @Body() dto: SongDto) {
    return this.library.createSong(churchId, dto);
  }

  @RequirePermissions(Permission.WORSHIP_MANAGE)
  @Put('songs/:id')
  updateSong(@ChurchId() churchId: string, @Param('id') id: string, @Body() dto: SongDto) {
    return this.announce(churchId, this.library.updateSong(churchId, id, dto));
  }

  @RequirePermissions(Permission.WORSHIP_MANAGE)
  @Delete('songs/:id')
  removeSong(@ChurchId() churchId: string, @Param('id') id: string) {
    return this.announce(churchId, this.library.removeSong(churchId, id));
  }

  @RequirePermissions(Permission.WORSHIP_MANAGE)
  @Post('songs/import')
  importSongs(@ChurchId() churchId: string, @Body() dto: SongImportDto) {
    return this.library.importSongs(churchId, dto.songs);
  }

  /** Texto de un Word o PDF para el importador. Los archivos de texto se leen directo en el navegador. */
  @RequirePermissions(Permission.WORSHIP_MANAGE)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('songs/extract')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }))
  extract(@ChurchId() _churchId: string, @UploadedFile(new ParseFilePipeBuilder().build({ fileIsRequired: true })) file: Express.Multer.File) {
    return this.library.extractText(file);
  }

  // Servicios

  /** Los servicios, con `live` si el control publicó algo en los últimos 15 minutos: así los músicos encuentran el culto en curso. */
  @Get('services')
  async serviceList(@ChurchId() churchId: string) {
    const list = await this.services.list(churchId);
    const live = await this.live.liveIds(
      list.map((s) => s.id),
      15 * 60_000,
    );
    return list.map((s) => ({ ...s, live: live.has(s.id) }));
  }

  @RequirePermissions(Permission.WORSHIP_MANAGE)
  @Post('services')
  createService(@ChurchId() churchId: string, @Body() dto: ServiceDto) {
    return this.services.create(churchId, dto);
  }

  @Get('services/:id')
  service(@ChurchId() churchId: string, @Param('id') id: string) {
    return this.services.get(churchId, id);
  }

  @Get('services/:id/bundle')
  bundle(@ChurchId() churchId: string, @Param('id') id: string) {
    return this.services.bundle(churchId, id);
  }

  @RequirePermissions(Permission.WORSHIP_MANAGE)
  @Put('services/:id')
  updateService(@ChurchId() churchId: string, @Param('id') id: string, @Body() dto: ServiceUpdateDto) {
    return this.announce(churchId, this.services.update(churchId, id, dto));
  }

  /** Agrega una canción de la biblioteca durante el culto. Cambia el servicio: exige WORSHIP_MANAGE. */
  @RequirePermissions(Permission.WORSHIP_MANAGE)
  @Post('services/:id/songs')
  addServiceSong(@ChurchId() churchId: string, @Param('id') id: string, @Body() dto: ServiceSongDto) {
    return this.announce(churchId, this.services.addSong(churchId, id, dto));
  }

  @RequirePermissions(Permission.WORSHIP_MANAGE)
  @Post('services/:id/duplicate')
  duplicateService(@ChurchId() churchId: string, @Param('id') id: string) {
    return this.services.duplicate(churchId, id);
  }

  @RequirePermissions(Permission.WORSHIP_MANAGE)
  @Delete('services/:id')
  removeService(@ChurchId() churchId: string, @Param('id') id: string) {
    return this.services.remove(churchId, id);
  }

  // Archivos

  @Get('media')
  media(@ChurchId() churchId: string, @Query() q: MediaQuery) {
    return this.library.media(churchId, q.purpose);
  }

  /** Subida a disco: un video puede pesar cientos de MB y no conviene tenerlo entero en memoria. */
  @RequirePermissions(Permission.WORSHIP_MANAGE)
  @Post('media')
  @UseInterceptors(FileInterceptor('file', { storage: diskStorage({ destination: tmpdir() }), limits: { fileSize: MEDIA_MAX_BYTES } }))
  upload(@ChurchId() churchId: string, @Query() q: MediaUploadQuery, @UploadedFile(new ParseFilePipeBuilder().build({ fileIsRequired: true })) file: Express.Multer.File) {
    return this.library.upload(churchId, q.purpose, file);
  }

  /** Subida directa al bucket (S3/R2), paso 1: devuelve la URL firmada. Con almacenamiento local, `direct: false`. */
  @RequirePermissions(Permission.WORSHIP_MANAGE)
  @Post('media/uploads')
  startUpload(@ChurchId() churchId: string, @Body() dto: UploadStartDto) {
    return this.library.startUpload(churchId, dto.purpose, dto.filename, dto.mime, dto.size);
  }

  /** Paso 2: el navegador terminó de subir. */
  @RequirePermissions(Permission.WORSHIP_MANAGE)
  @Post('media/:id/complete')
  @HttpCode(200)
  completeUpload(@ChurchId() churchId: string, @Param('id') id: string) {
    return this.library.completeUpload(churchId, id);
  }

  @RequirePermissions(Permission.WORSHIP_MANAGE)
  @Patch('media/:id')
  renameMedia(@ChurchId() churchId: string, @Param('id') id: string, @Body('name') name: unknown) {
    if (typeof name !== 'string') throw new BadRequestException('Escribe un nombre');
    return this.announce(churchId, this.library.renameMedia(churchId, id, name));
  }

  @RequirePermissions(Permission.WORSHIP_MANAGE)
  @Delete('media/:id')
  removeMedia(@ChurchId() churchId: string, @Param('id') id: string) {
    return this.announce(churchId, this.library.removeMedia(churchId, id));
  }

  /**
   * Reproduce un archivo con soporte de rangos (adelantar un video). No usa `x-church-id`: los elementos
   * <video> y <audio> no mandan encabezados, así que se valida la iglesia del archivo contra la de la cuenta.
   */
  @SkipThrottle()
  @Get('media/:id/file')
  async file(@CurrentUser() user: AuthUser, @Param('id') id: string, @Headers('range') range: string | undefined, @Res() res: Response) {
    const media = await this.library.mediaFile(id);
    if (!user.isSuperAdmin && user.churchId !== media.churchId) throw new ForbiddenException();
    // Con S3/R2, el navegador lo lee directo del bucket: el video no pasa por el servidor.
    if (this.storage.direct) return redirectTo(res, await this.storage.downloadUrl(media.storageKey));
    res.setHeader('Content-Type', media.mime);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    // Un SVG abierto directo no puede ejecutar scripts.
    if (media.mime === 'image/svg+xml') res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
    const match = range && /^bytes=(\d*)-(\d*)$/.exec(range);
    if (match && (match[1] || match[2])) {
      let start = match[1] ? Number(match[1]) : Math.max(0, media.size - Number(match[2]));
      let end = match[1] && match[2] ? Math.min(Number(match[2]), media.size - 1) : media.size - 1;
      if (start >= media.size || start > end) {
        res.status(416).setHeader('Content-Range', `bytes */${media.size}`);
        return res.end();
      }
      start = Math.max(0, start);
      end = Math.max(start, end);
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${media.size}`);
      res.setHeader('Content-Length', String(end - start + 1));
      const stream = await this.storage.getRange(media.storageKey, start, end);
      stream.on('error', () => res.destroy());
      return stream.pipe(res);
    }
    res.setHeader('Content-Length', String(media.size));
    const stream = await this.storage.get(media.storageKey);
    stream.on('error', () => res.destroy());
    return stream.pipe(res);
  }

  @RequirePermissions(Permission.WORSHIP_MANAGE)
  @Post('media/:id/retry')
  retrySlides(@ChurchId() churchId: string, @Param('id') id: string) {
    return this.library.retrySlides(churchId, id);
  }

  /** Imagen de una diapositiva. Como los archivos, se valida la iglesia de la cuenta: <img> no manda encabezados. */
  @SkipThrottle()
  @Get('media/:id/slides/:n')
  async slide(@CurrentUser() user: AuthUser, @Param('id') id: string, @Param('n', ParseIntPipe) n: number, @Res() res: Response) {
    const slide = await this.library.slideFile(id, n);
    if (!user.isSuperAdmin && user.churchId !== slide.churchId) throw new ForbiddenException();
    if (this.storage.direct) return redirectTo(res, await this.storage.downloadUrl(slide.key));
    res.setHeader('Content-Type', slide.mime);
    // Las imágenes de una presentación no cambian: el proyector las guarda y no las vuelve a pedir.
    res.setHeader('Cache-Control', 'private, max-age=604800, immutable');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const stream = await this.storage.get(slide.key);
    stream.on('error', () => res.destroy());
    return stream.pipe(res);
  }

  // Apariencia

  @Get('appearance')
  appearance(@ChurchId() churchId: string) {
    return this.library.appearance(churchId);
  }

  @RequirePermissions(Permission.WORSHIP_MANAGE)
  @Put('appearance')
  updateAppearance(@ChurchId() churchId: string, @Body() dto: AppearanceDto) {
    return this.announce(churchId, this.library.updateAppearance(churchId, dto));
  }

  // En vivo

  /** El control publica el estado en cada cambio. Es pequeño: se manda completo. Si otro control cambió antes, `ok: false` y el estado vigente. */
  @SkipThrottle()
  @RequirePermissions(Permission.WORSHIP_OPERATE, Permission.WORSHIP_MANAGE)
  @Post('live/:serviceId')
  @HttpCode(200)
  async publish(@ChurchId() churchId: string, @Param('serviceId') serviceId: string, @Body() dto: LiveSnapshotDto) {
    await this.services.assertService(churchId, serviceId);
    return this.live.publish(serviceId, { ...dto, state: { ...dto.state, message: dto.state.message ?? null } });
  }

  /** Señal periódica de una ventana de proyección: los controles saben que hay una, aunque esté en otro equipo. */
  @SkipThrottle()
  @RequirePermissions(Permission.WORSHIP_OPERATE, Permission.WORSHIP_MANAGE)
  @Post('live/:serviceId/screen')
  @HttpCode(200)
  async screen(@ChurchId() churchId: string, @Param('serviceId') serviceId: string, @Body() dto: ScreenDto) {
    await this.services.assertService(churchId, serviceId);
    await this.live.screen(serviceId, { event: dto.event, itemIndex: dto.itemIndex });
    return { ok: true };
  }

  /** Aviso de un músico al resto del equipo y al operador. Hasta 6 cada 10 segundos por persona. */
  @Post('live/:serviceId/messages')
  @HttpCode(200)
  async teamMessage(@ChurchId() churchId: string, @CurrentUser() user: AuthUser, @Param('serviceId') serviceId: string, @Body() dto: TeamMessageDto) {
    const text = dto.text.trim();
    if (!text) throw new BadRequestException('Escribe un aviso');
    await this.services.assertService(churchId, serviceId);
    if (!(await this.live.allow(user.id, 6, 10))) throw new HttpException('Estás mandando avisos muy seguido. Espera unos segundos.', HttpStatus.TOO_MANY_REQUESTS);
    const message = { id: randomUUID(), userId: user.id, name: await this.library.displayName(user.id), text, at: Date.now() };
    await this.live.sendMessage(serviceId, message);
    return message;
  }

  @Get('quick-messages')
  quickMessages(@ChurchId() churchId: string, @CurrentUser() user: AuthUser) {
    return this.library.quickMessages(churchId, user.id);
  }

  @Put('quick-messages')
  saveQuickMessages(@ChurchId() churchId: string, @CurrentUser() user: AuthUser, @Body() dto: QuickMessagesDto) {
    return this.library.saveQuickMessages(churchId, user.id, dto.messages);
  }

  @Get('live/:serviceId')
  async current(@ChurchId() churchId: string, @Param('serviceId') serviceId: string) {
    await this.services.assertService(churchId, serviceId);
    return { snapshot: await this.live.current(serviceId) };
  }

  /**
   * Estado en vivo para controles, proyectores y músicos (SSE). Al conectarse reciben el último estado y después cada cambio.
   * Caddy enruta este camino sin comprimir: la compresión retiene los eventos.
   */
  @SkipThrottle()
  @Sse('live/:serviceId/events')
  async events(@ChurchId() churchId: string, @CurrentUser() user: AuthUser, @Param('serviceId') serviceId: string, @Req() req: Request): Promise<Observable<MessageEvent>> {
    if (!can(user, Permission.WORSHIP_VIEW, Permission.WORSHIP_OPERATE, Permission.WORSHIP_MANAGE)) throw new ForbiddenException();
    await this.services.assertService(churchId, serviceId);
    const { events, ready, leave } = this.live.join(serviceId, churchId);
    req.on('close', leave);
    const current = () =>
      from(this.live.current(serviceId)).pipe(
        filter((s) => !!s),
        map((s): MessageEvent => ({ type: 'state', data: s })),
      );
    const first = from(ready).pipe(switchMap(current));
    const updates = events.pipe(
      map((e): MessageEvent => {
        if (e.type === 'state') return { type: 'state', data: e.snapshot };
        if (e.type === 'message') return { type: 'message', data: e.message };
        return e.type === 'screen' ? { type: 'screen', data: e.screen } : { type: 'changed', data: '' };
      }),
    );
    // Con cada latido va también el estado: si un cambio se perdió, la pantalla se corrige sola.
    const ping = interval(PING_MS).pipe(switchMap(() => concat(of<MessageEvent>({ type: 'ping', data: '' }), current())));
    return merge(concat(of<MessageEvent>({ type: 'ready', data: '' }), first), updates, ping).pipe(finalize(leave));
  }
}
