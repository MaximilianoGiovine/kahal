/**
 * Copia al bucket (S3 / Cloudflare R2) los archivos guardados en el disco del servidor, con la misma ruta.
 * Se corre una vez, antes de cambiar STORAGE_DRIVER a "s3":
 *
 *   docker compose exec api npm run storage:migrate
 *
 * Usa las variables S3_* de la API y UPLOAD_DIR. No borra nada del disco. Se puede volver a correr:
 * lo que ya está en el bucket con el mismo tamaño se saltea.
 */
import { HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { createReadStream, promises as fs } from 'fs';
import { extname, join, relative, resolve, sep } from 'path';

const MIME: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.pdf': 'application/pdf',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.ogv': 'video/ogg',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.flac': 'audio/flac',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.ppsx': 'application/vnd.openxmlformats-officedocument.presentationml.slideshow',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.odp': 'application/vnd.oasis.opendocument.presentation',
};

function required(name: string) {
  const value = process.env[name];
  if (!value) {
    console.error(`Falta la variable ${name}.`);
    process.exit(1);
  }
  return value;
}

async function* walk(dir: string): AsyncGenerator<string> {
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(path);
    else if (entry.isFile()) yield path;
  }
}

async function main() {
  const root = resolve(process.env.UPLOAD_DIR ?? './uploads');
  const bucket = required('S3_BUCKET');
  const s3 = new S3Client({
    region: process.env.S3_REGION ?? 'auto',
    endpoint: required('S3_ENDPOINT'),
    forcePathStyle: true,
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
    credentials: { accessKeyId: required('S3_ACCESS_KEY'), secretAccessKey: required('S3_SECRET_KEY') },
  });

  try {
    await fs.access(root);
  } catch {
    console.log(`No hay archivos en ${root}: nada que copiar.`);
    return;
  }

  let copied = 0;
  let skipped = 0;
  let failed = 0;
  let bytes = 0;
  for await (const path of walk(root)) {
    const key = relative(root, path).split(sep).join('/');
    const { size } = await fs.stat(path);
    try {
      const existing = await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: key })).catch(() => null);
      if (existing?.ContentLength === size) {
        skipped++;
        continue;
      }
      await s3.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          Body: createReadStream(path),
          ContentLength: size,
          ContentType: MIME[extname(path).toLowerCase()] ?? 'application/octet-stream',
        }),
      );
      copied++;
      bytes += size;
      if (copied % 50 === 0) console.log(`  ${copied} archivos copiados…`);
    } catch (e) {
      failed++;
      console.error(`No se pudo copiar ${key}: ${e instanceof Error ? e.message : e}`);
    }
  }
  console.log(`Listo: ${copied} copiados (${(bytes / 1024 / 1024).toFixed(1)} MB), ${skipped} ya estaban, ${failed} con error.`);
  if (failed) process.exit(1);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
