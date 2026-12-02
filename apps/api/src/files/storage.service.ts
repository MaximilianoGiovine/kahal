import { DeleteObjectCommand, DeleteObjectsCommand, GetObjectCommand, HeadObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createReadStream, promises as fs } from 'fs';
import { dirname, join, resolve, sep } from 'path';
import { Readable } from 'stream';

/** Una URL firmada para reproducir vale 6 horas: alcanza para cualquier culto, aunque el video empiece tarde. */
const GET_URL_SECONDS = 6 * 60 * 60;
/** Para subir: 2 horas, de sobra para un video grande con una conexión lenta. */
const PUT_URL_SECONDS = 2 * 60 * 60;

/**
 * Almacenamiento de archivos. Driver "local" (volumen Docker) por defecto;
 * "s3" para cualquier proveedor compatible (Cloudflare R2, AWS, Backblaze, etc.).
 * Con "s3", los archivos grandes de Escenario suben y se reproducen directo entre el navegador y el bucket
 * (URLs firmadas): no pasan por el servidor.
 */
/** Carpeta de los archivos de Kahal (noticias y avisos), legibles desde cualquier iglesia. */
export const PLATFORM_FOLDER = 'platform';

@Injectable()
export class StorageService implements OnModuleInit {
  private readonly logger = new Logger(StorageService.name);
  private readonly driver: 'local' | 's3';
  private readonly root: string;
  private s3?: S3Client;
  private bucket?: string;

  constructor(private readonly config: ConfigService) {
    this.driver = config.get('STORAGE_DRIVER') === 's3' ? 's3' : 'local';
    this.root = resolve(config.get('UPLOAD_DIR') ?? './uploads');
  }

  async onModuleInit() {
    if (this.driver === 's3') {
      this.bucket = this.config.getOrThrow('S3_BUCKET');
      this.s3 = new S3Client({
        region: this.config.get('S3_REGION') ?? 'auto',
        endpoint: this.config.get('S3_ENDPOINT'),
        forcePathStyle: true,
        // R2 no admite las sumas de verificación que el SDK agrega por defecto desde 2025: solo cuando hacen falta.
        requestChecksumCalculation: 'WHEN_REQUIRED',
        responseChecksumValidation: 'WHEN_REQUIRED',
        credentials: {
          accessKeyId: this.config.getOrThrow('S3_ACCESS_KEY'),
          secretAccessKey: this.config.getOrThrow('S3_SECRET_KEY'),
        },
      });
    } else {
      await fs.mkdir(this.root, { recursive: true });
    }
    this.logger.log(`Almacenamiento: ${this.driver}`);
  }

  async put(key: string, body: Buffer, contentType: string) {
    if (this.s3) {
      await this.s3.send(new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: body, ContentType: contentType }));
      return;
    }
    const path = this.localPath(key);
    await fs.mkdir(dirname(path), { recursive: true });
    await fs.writeFile(path, body);
  }

  /** Los archivos pueden ir directo entre el navegador y el bucket (driver s3). */
  get direct() {
    return !!this.s3;
  }

  /** URL para que el navegador suba el archivo directo al bucket con un PUT. */
  async uploadUrl(key: string, contentType: string, size: number) {
    if (!this.s3) throw new Error('Subida directa no disponible con el almacenamiento local');
    return getSignedUrl(this.s3, new PutObjectCommand({ Bucket: this.bucket, Key: key, ContentType: contentType, ContentLength: size }), {
      expiresIn: PUT_URL_SECONDS,
    });
  }

  /**
   * URL temporal para leer el archivo directo del bucket. Se firma con la hora en punto: durante esa hora la URL
   * es siempre la misma y el navegador puede guardar el archivo en caché (diapositivas, fondos).
   */
  async downloadUrl(key: string) {
    if (!this.s3) throw new Error('Descarga directa no disponible con el almacenamiento local');
    const signingDate = new Date(Math.floor(Date.now() / 3_600_000) * 3_600_000);
    return getSignedUrl(this.s3, new GetObjectCommand({ Bucket: this.bucket, Key: key }), { expiresIn: GET_URL_SECONDS, signingDate });
  }

  /** Tamaño de un archivo en el bucket, o `null` si no existe. */
  async size(key: string): Promise<number | null> {
    if (this.s3) {
      try {
        const res = await this.s3.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
        return res.ContentLength ?? 0;
      } catch {
        return null;
      }
    }
    try {
      return (await fs.stat(this.localPath(key))).size;
    } catch {
      return null;
    }
  }

  /** Sube un archivo que ya está en disco (subidas grandes, como videos) sin cargarlo entero en memoria. */
  async putFile(key: string, filePath: string, contentType: string) {
    if (this.s3) {
      const { size } = await fs.stat(filePath);
      await this.s3.send(new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: createReadStream(filePath), ContentType: contentType, ContentLength: size }));
      return;
    }
    const path = this.localPath(key);
    await fs.mkdir(dirname(path), { recursive: true });
    await fs.copyFile(filePath, path);
  }

  /** Lee un tramo del archivo (bytes `start` a `end`, inclusive): permite adelantar videos y audios. */
  async getRange(key: string, start: number, end: number): Promise<Readable> {
    if (this.s3) {
      try {
        const res = await this.s3.send(new GetObjectCommand({ Bucket: this.bucket, Key: key, Range: `bytes=${start}-${end}` }));
        return res.Body as Readable;
      } catch {
        throw new NotFoundException('Archivo no encontrado');
      }
    }
    const path = this.localPath(key);
    try {
      await fs.access(path);
    } catch {
      throw new NotFoundException('Archivo no encontrado');
    }
    return createReadStream(path, { start, end });
  }

  async get(key: string): Promise<Readable> {
    if (this.s3) {
      try {
        const res = await this.s3.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
        return res.Body as Readable;
      } catch {
        throw new NotFoundException('Archivo no encontrado');
      }
    }
    const path = this.localPath(key);
    try {
      await fs.access(path);
    } catch {
      throw new NotFoundException('Archivo no encontrado');
    }
    return createReadStream(path);
  }

  async delete(key: string) {
    if (this.s3) {
      await this.s3.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
      return;
    }
    await fs.rm(this.localPath(key), { force: true });
  }

  /** Borra todos los archivos bajo un prefijo, como la carpeta de una iglesia. */
  async deletePrefix(prefix: string) {
    if (this.s3) {
      let token: string | undefined;
      do {
        const page = await this.s3.send(new ListObjectsV2Command({ Bucket: this.bucket, Prefix: prefix, ContinuationToken: token }));
        const objects = (page.Contents ?? []).map((o) => ({ Key: o.Key! }));
        if (objects.length) {
          try {
            await this.s3.send(new DeleteObjectsCommand({ Bucket: this.bucket, Delete: { Objects: objects } }));
          } catch (e) {
            // Algunos proveedores compatibles rechazan el borrado en lote: se borra de a uno.
            this.logger.warn(`Borrado en lote rechazado (${e instanceof Error ? e.message : e}); se borra de a uno`);
            for (const { Key } of objects) await this.s3.send(new DeleteObjectCommand({ Bucket: this.bucket, Key }));
          }
        }
        token = page.NextContinuationToken;
      } while (token);
      return;
    }
    await fs.rm(this.localPath(prefix.replace(/\/+$/, '')), { recursive: true, force: true });
  }

  private localPath(key: string) {
    const path = resolve(join(this.root, key));
    if (!path.startsWith(this.root + sep)) throw new NotFoundException('Archivo no encontrado');
    return path;
  }
}
