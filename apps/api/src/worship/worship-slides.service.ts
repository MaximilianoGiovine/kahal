import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { WorshipMediaStatus } from '@prisma/client';
import { execFile } from 'child_process';
import { randomUUID } from 'crypto';
import { createWriteStream, promises as fs } from 'fs';
import { tmpdir } from 'os';
import { PDFParse } from 'pdf-parse';
import { join } from 'path';
import { pipeline } from 'stream/promises';
import { StorageService } from '../files/storage.service';
import { PrismaService } from '../prisma/prisma.service';

/** Una presentación con más diapositivas que esto no es un sermón: se rechaza para no llenar el disco. */
const MAX_SLIDES = 300;
/** Ancho de las imágenes: nítido en un proyector Full HD. */
const SLIDE_WIDTH = 1920;
/** LibreOffice puede colgarse con un archivo dañado. */
const CONVERT_TIMEOUT_MS = 3 * 60_000;

export const slidesPrefix = (churchId: string, mediaId: string) => `${churchId}/worship/slides/${mediaId}/`;
export const slideKey = (churchId: string, mediaId: string, n: number, ext: string) => `${slidesPrefix(churchId, mediaId)}${n}.${ext}`;

class SlidesError extends Error {}

function run(cmd: string, args: string[], timeout: number) {
  return new Promise<void>((resolve, reject) => {
    execFile(cmd, args, { timeout, maxBuffer: 4 * 1024 * 1024 }, (error, _stdout, stderr) => {
      if (error) reject(Object.assign(error, { stderr: String(stderr ?? '') }));
      else resolve();
    });
  });
}

async function available(cmd: string) {
  try {
    await run(cmd, ['--version'], 15_000);
    return true;
  } catch (e) {
    // pdftoppm imprime la versión y sale con código distinto de cero en algunas versiones.
    return (e as NodeJS.ErrnoException).code !== 'ENOENT';
  }
}

/**
 * Convierte presentaciones (PowerPoint, Impress, PDF) en una imagen por diapositiva.
 * PowerPoint → PDF con LibreOffice; PDF → JPG con Poppler (pdftoppm). Sin Poppler, se usa pdf-parse (PNG).
 * Corre de a una por proceso: LibreOffice usa mucha memoria. Lo que quedó a medias por un reinicio se retoma al arrancar.
 */
@Injectable()
export class WorshipSlidesService implements OnApplicationBootstrap {
  private readonly logger = new Logger(WorshipSlidesService.name);
  private readonly soffice: string;
  private readonly queue: string[] = [];
  private running = false;
  private tools?: Promise<{ soffice: boolean; pdftoppm: boolean }>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    config: ConfigService,
  ) {
    this.soffice = config.get<string>('SOFFICE_PATH') ?? 'soffice';
  }

  async onApplicationBootstrap() {
    const pending = await this.prisma.worshipMedia.findMany({ where: { status: WorshipMediaStatus.PROCESSING }, select: { id: true }, orderBy: { createdAt: 'asc' } });
    for (const { id } of pending) this.enqueue(id);
    void this.detect().then((t) => this.logger.log(`Presentaciones: LibreOffice ${t.soffice ? 'disponible' : 'no instalado (solo PDF)'}, Poppler ${t.pdftoppm ? 'disponible' : 'no instalado'}`));
  }

  private detect() {
    this.tools ??= Promise.all([available(this.soffice), available('pdftoppm')]).then(([soffice, pdftoppm]) => ({ soffice, pdftoppm }));
    return this.tools;
  }

  /** El servidor puede convertir PowerPoint (si no, solo acepta PDF). */
  async canConvertOffice() {
    return (await this.detect()).soffice;
  }

  enqueue(mediaId: string) {
    if (!this.queue.includes(mediaId)) this.queue.push(mediaId);
    void this.drain();
  }

  private async drain() {
    if (this.running) return;
    this.running = true;
    try {
      while (this.queue.length) {
        const id = this.queue.shift()!;
        await this.convert(id).catch((e) => this.logger.error(`Presentación ${id}: ${e instanceof Error ? e.message : e}`));
      }
    } finally {
      this.running = false;
    }
  }

  private async convert(mediaId: string) {
    const media = await this.prisma.worshipMedia.findUnique({ where: { id: mediaId }, select: { id: true, churchId: true, storageKey: true, mime: true, status: true } });
    if (!media || media.status !== WorshipMediaStatus.PROCESSING) return;
    const dir = join(tmpdir(), `kahal-slides-${randomUUID()}`);
    await fs.mkdir(dir, { recursive: true });
    try {
      const ext = media.storageKey.split('.').pop() ?? 'bin';
      const source = join(dir, `presentacion.${ext}`);
      await pipeline(await this.storage.get(media.storageKey), createWriteStream(source));

      const pdf = ext === 'pdf' ? source : await this.toPdf(source, dir);
      const { files, slideExt } = await this.toImages(pdf, join(dir, 'slides'));
      if (!files.length) throw new SlidesError('La presentación no tiene diapositivas.');
      if (files.length > MAX_SLIDES) throw new SlidesError(`La presentación tiene más de ${MAX_SLIDES} diapositivas.`);

      // Por si se reintenta: se borran las imágenes de un intento anterior.
      await this.storage.deletePrefix(slidesPrefix(media.churchId, media.id)).catch(() => undefined);
      for (const [i, file] of files.entries()) {
        await this.storage.putFile(slideKey(media.churchId, media.id, i + 1, slideExt), file, slideExt === 'png' ? 'image/png' : 'image/jpeg');
      }
      // Si la borraron mientras se convertía, no se resucita.
      const updated = await this.prisma.worshipMedia.updateMany({
        where: { id: media.id, status: WorshipMediaStatus.PROCESSING },
        data: { status: WorshipMediaStatus.READY, pageCount: files.length, slideExt, error: null },
      });
      if (!updated.count) await this.storage.deletePrefix(slidesPrefix(media.churchId, media.id)).catch(() => undefined);
      // El servicio que la usa cambia de versión: los músicos y la proyección la vuelven a pedir.
      await this.prisma.worshipService.updateMany({ where: { items: { some: { mediaId: media.id } } }, data: { updatedAt: new Date() } });
    } catch (e) {
      const message = e instanceof SlidesError ? e.message : 'No se pudo convertir la presentación. Prueba exportarla como PDF y subirla de nuevo.';
      if (!(e instanceof SlidesError)) this.logger.warn(`Conversión de ${mediaId}: ${e instanceof Error ? e.message : e}${(e as { stderr?: string }).stderr ? ` · ${(e as { stderr?: string }).stderr}` : ''}`);
      await this.prisma.worshipMedia.updateMany({ where: { id: mediaId, status: WorshipMediaStatus.PROCESSING }, data: { status: WorshipMediaStatus.FAILED, error: message } });
    } finally {
      await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  private async toPdf(source: string, dir: string) {
    if (!(await this.detect()).soffice) throw new SlidesError('Este servidor no puede convertir PowerPoint. Exporta la presentación como PDF y súbela.');
    // Perfil propio en cada conversión: LibreOffice no admite dos procesos con el mismo perfil.
    const profile = `file://${join(dir, 'perfil')}`;
    await run(this.soffice, [`-env:UserInstallation=${profile}`, '--headless', '--norestore', '--convert-to', 'pdf', '--outdir', dir, source], CONVERT_TIMEOUT_MS);
    const pdf = source.replace(/\.[^.]+$/, '.pdf');
    try {
      await fs.access(pdf);
    } catch {
      throw new SlidesError('No se pudo abrir la presentación. Puede estar dañada o protegida con contraseña.');
    }
    return pdf;
  }

  private async toImages(pdf: string, out: string): Promise<{ files: string[]; slideExt: 'jpg' | 'png' }> {
    await fs.mkdir(out, { recursive: true });
    if ((await this.detect()).pdftoppm) {
      await run('pdftoppm', ['-jpeg', '-jpegopt', 'quality=88', '-scale-to-x', String(SLIDE_WIDTH), '-scale-to-y', '-1', '-l', String(MAX_SLIDES + 1), pdf, join(out, 's')], CONVERT_TIMEOUT_MS);
      const names = (await fs.readdir(out)).filter((n) => n.endsWith('.jpg'));
      const number = (n: string) => Number(/(\d+)\.jpg$/.exec(n)?.[1] ?? 0);
      return { files: names.sort((a, b) => number(a) - number(b)).map((n) => join(out, n)), slideExt: 'jpg' };
    }
    // Sin Poppler (por ejemplo, en desarrollo): pdf-parse dibuja cada página. De a diez, para no tener todo en memoria.
    const parser = new PDFParse({ data: await fs.readFile(pdf) });
    try {
      const { total } = await parser.getInfo();
      if (total > MAX_SLIDES) throw new SlidesError(`La presentación tiene más de ${MAX_SLIDES} diapositivas.`);
      const files: string[] = [];
      for (let first = 1; first <= total; first += 10) {
        const partial = Array.from({ length: Math.min(10, total - first + 1) }, (_, i) => first + i);
        const shots = await parser.getScreenshot({ partial, desiredWidth: SLIDE_WIDTH, imageBuffer: true, imageDataUrl: false });
        for (const page of shots.pages) {
          const file = join(out, `s-${page.pageNumber}.png`);
          await fs.writeFile(file, page.data);
          files.push(file);
        }
      }
      return { files, slideExt: 'png' };
    } catch (e) {
      if (e instanceof SlidesError) throw e;
      throw new SlidesError('No se pudo leer el PDF.');
    } finally {
      await parser.destroy().catch(() => undefined);
    }
  }
}
