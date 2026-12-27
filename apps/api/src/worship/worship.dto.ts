import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsISO8601, IsObject, IsOptional, IsString, Max, MaxLength, Min, MinLength, ValidateNested } from 'class-validator';

export const KEYS = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'] as const;

/** Fondos predefinidos de la proyección. Los nombres coinciden con los de la web. */
export const BACKGROUNDS = ['violeta', 'medianoche', 'aurora', 'oceano', 'bosque', 'brasas', 'rosa', 'dorado', 'grafito', 'amanecer', 'particulas', 'estrellas'] as const;

/** Texto máximo de una canción: alcanza de sobra para la letra más larga con acordes. */
const SONG_TEXT_MAX = 20_000;

export const SERVICE_MAX_ITEMS = 100;

export class SongDto {
  @IsString() @MinLength(1, { message: 'Escribe el título de la canción' }) @MaxLength(160) title: string;
  @IsOptional() @IsString() @MaxLength(160) author?: string;
  @IsIn(KEYS, { message: 'Tono inválido' }) key: string;
  @IsString() @MaxLength(SONG_TEXT_MAX, { message: 'La canción es demasiado larga' }) text: string;
  /** Pista de audio ya subida (`null` la quita). */
  @IsOptional() @IsString() trackId?: string | null;
}

export class SongImportDto {
  @IsArray()
  @ArrayMaxSize(50, { message: 'Importa hasta 50 canciones por vez' })
  @ValidateNested({ each: true })
  @Type(() => SongDto)
  songs: SongDto[];
}

export class SongsQuery {
  @IsOptional() @IsString() @MaxLength(100) q?: string;
}

export class ServiceDto {
  @IsString() @MinLength(1, { message: 'Ponle un nombre al servicio' }) @MaxLength(120) name: string;
  @IsOptional() @IsISO8601({}, { message: 'Fecha inválida' }) date?: string | null;
}

export class ServiceItemDto {
  @IsIn(['song', 'video', 'slides']) kind: 'song' | 'video' | 'slides';
  @IsOptional() @IsString() songId?: string;
  @IsOptional() @IsString() mediaId?: string;
}

/** Agregar una canción de la biblioteca sin reescribir el resto del servicio (buscador de En vivo). */
export class ServiceSongDto {
  @IsString() @MinLength(1) @MaxLength(60) songId: string;
  /** Elemento después del cual va. Sin él, o si ya no existe, la canción queda al final. */
  @IsOptional() @IsString() @MaxLength(60) afterItemId?: string;
}

export class ServiceUpdateDto {
  @IsOptional() @IsString() @MinLength(1, { message: 'Ponle un nombre al servicio' }) @MaxLength(120) name?: string;
  @IsOptional() @IsISO8601({}, { message: 'Fecha inválida' }) date?: string | null;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(SERVICE_MAX_ITEMS, { message: `Un servicio admite hasta ${SERVICE_MAX_ITEMS} elementos` })
  @ValidateNested({ each: true })
  @Type(() => ServiceItemDto)
  items?: ServiceItemDto[];
}

export const MEDIA_PURPOSES = ['SERVICE_VIDEO', 'TRACK', 'BACKGROUND', 'LOGO', 'PRESENTATION'] as const;
export type MediaPurposeParam = (typeof MEDIA_PURPOSES)[number];

export class MediaQuery {
  @IsOptional() @IsIn(MEDIA_PURPOSES) purpose?: MediaPurposeParam;
}

export class MediaUploadQuery {
  @IsIn(MEDIA_PURPOSES, { message: 'Tipo de archivo inválido' }) purpose: MediaPurposeParam;
}

export class UploadStartDto {
  @IsIn(MEDIA_PURPOSES, { message: 'Tipo de archivo inválido' }) purpose: MediaPurposeParam;
  @IsString() @MinLength(1) @MaxLength(255) filename: string;
  @IsString() @MaxLength(120) mime: string;
  @IsInt() @Min(1) @Max(5 * 1024 * 1024 * 1024) size: number;
}

export class AppearanceDto {
  /** Fondo predefinido o "media:{id}". */
  @IsOptional() @IsString() @MaxLength(60) background?: string;
  @IsOptional() @IsString() @MaxLength(80) churchName?: string | null;
  @IsOptional() @IsString() logoId?: string | null;
}

/** Estado en vivo que publica el control. Se valida campo por campo: los músicos lo reciben tal cual. */
export class LiveStateDto {
  @IsInt() @Min(0) @Max(1000) itemIndex: number;
  @IsInt() @Min(0) @Max(1000) sectionIndex: number;
  @IsBoolean() blank: boolean;
  @IsBoolean() videoPlaying: boolean;
  @IsBoolean() videoPaused: boolean;
  @IsBoolean() videoError: boolean;
  @IsBoolean() trackPlaying: boolean;
  @IsOptional() @IsString() @MaxLength(40) message: string | null;
  @IsInt() @Min(0) messageSeq: number;
}

export class TeamMessageDto {
  @IsString() @MinLength(1, { message: 'Escribe un aviso' }) @MaxLength(40, { message: 'El aviso no puede superar los 40 caracteres' }) text: string;
}

export class QuickMessagesDto {
  @IsArray()
  @ArrayMaxSize(12, { message: 'Deja hasta 12 avisos rápidos' })
  @IsString({ each: true })
  @MaxLength(40, { each: true, message: 'Cada aviso puede tener hasta 40 caracteres' })
  messages: string[];
}

export class LiveSnapshotDto {
  @IsObject() @ValidateNested() @Type(() => LiveStateDto) state: LiveStateDto;
  /** Versión del servicio que tiene cargada el control: si cambió, los músicos lo vuelven a pedir. */
  @IsString() @MaxLength(80) rev: string;
  /** Versión del estado de la que parte el control. Si ya hay otra más nueva, el cambio no se aplica. */
  @IsOptional() @IsInt() @Min(0) base?: number;
  /** Identifica al control que publica: reconoce sus propios envíos. */
  @IsOptional() @IsString() @MaxLength(60) origin?: string;
  /** Solo avisa que el culto sigue en curso: no cambia la versión. */
  @IsOptional() @IsBoolean() beat?: boolean;
}

/** Señal de una ventana de proyección, abierta en cualquier equipo. */
export class ScreenDto {
  /** El video que proyectaba terminó o no se pudo reproducir. */
  @IsOptional() @IsIn(['ended', 'error']) event?: 'ended' | 'error';
  @IsOptional() @IsInt() @Min(0) @Max(1000) itemIndex?: number;
}
