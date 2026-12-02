'use client';

import clsx from 'clsx';
import { Play } from 'lucide-react';
import { useEffect, useRef, type Ref } from 'react';
import { slideUrl, type Appearance } from '@/lib/escenario/api';
import { backgroundById } from '@/lib/escenario/backgrounds';
import type { ProjState } from '@/lib/escenario/live';
import { projectedLines } from '@/lib/escenario/song';

export interface VideoSource {
  src: string;
  /** `master`: este elemento reproduce el video con sonido. `mirror`: otra ventana lo reproduce; aquí solo se indica. */
  role: 'master' | 'mirror';
  paused?: boolean;
  /** Para la indicación en modo espejo. */
  time?: number;
  duration?: number;
  ref?: Ref<HTMLVideoElement>;
  onProgress?: (time: number, duration: number) => void;
  onEnded?: () => void;
  onError?: () => void;
}

/**
 * Lo que ve la congregación. La misma superficie sirve de vista previa, de ventana del proyector y de vista en la tablet.
 * Capas, de abajo hacia arriba: fondo → oscurecimiento → diapositiva (letra o logo, con fundido) → video.
 * El fondo vive en su propia capa: un video de fondo no se reinicia al cambiar de diapositiva.
 */
export function ProjectionSurface({
  appearance,
  proj,
  video,
  className,
  rounded = true,
}: {
  appearance: Appearance | undefined;
  proj: ProjState;
  video?: VideoSource | null;
  className?: string;
  rounded?: boolean;
}) {
  const bg = backgroundById(appearance?.background ?? 'violeta');
  const custom = appearance?.backgroundMedia ?? null;
  const light = !custom && !!bg.light;
  const slideKey = proj.kind === 'lyrics' ? `l:${proj.section.i}:${proj.section.lines.join('|')}` : proj.kind === 'slide' ? `s:${proj.item.mediaId}:${proj.index}` : proj.kind;

  return (
    <div className={clsx('proj-surface relative isolate overflow-hidden bg-black select-none', rounded && 'rounded-xl', light && 'proj-light', className)}>
      <BackgroundLayer appearance={appearance} />
      {custom && <div className="absolute inset-0 bg-black/35" aria-hidden />}
      {proj.kind === 'slide' ? (
        <SlideLayer key={slideKey} mediaId={proj.item.mediaId} index={proj.index} count={proj.item.count} />
      ) : (
        <div key={slideKey} className="proj-fade absolute inset-0 flex items-center justify-center p-[6cqw]">
          {proj.kind === 'lyrics' ? <Lyrics lines={projectedLines(proj.section)} /> : <Logo appearance={appearance} light={light} />}
        </div>
      )}
      {proj.kind === 'video' && video && <VideoLayer video={video} title={proj.item.title} />}
    </div>
  );
}

function Lyrics({ lines }: { lines: string[] }) {
  // Menos líneas, letra más grande. Medido en ancho del contenedor: se ve igual en la vista previa y en el proyector.
  const size = lines.length <= 2 ? 6.2 : lines.length <= 4 ? 5.2 : lines.length <= 6 ? 4.2 : lines.length <= 8 ? 3.4 : 2.7;
  return (
    <div className="proj-lyrics text-center" style={{ fontSize: `${size}cqw` }}>
      {lines.map((line, i) => (
        <p key={i}>{line}</p>
      ))}
    </div>
  );
}

/**
 * Diapositiva a pantalla completa sobre fondo negro (trae su propio diseño). Deja cargadas las dos siguientes:
 * al pulsar Siguiente aparecen al instante, aunque el wifi esté lento.
 */
function SlideLayer({ mediaId, index, count }: { mediaId: string; index: number; count: number }) {
  useEffect(() => {
    for (const n of [index + 1, index + 2]) if (n < count) new Image().src = slideUrl(mediaId, n);
  }, [mediaId, index, count]);
  return (
    <div className="proj-fade absolute inset-0 bg-black">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={slideUrl(mediaId, index)} alt={`Diapositiva ${index + 1}`} className="h-full w-full object-contain" draggable={false} />
    </div>
  );
}

function Logo({ appearance, light }: { appearance: Appearance | undefined; light: boolean }) {
  const src = appearance?.logo?.url ?? appearance?.churchLogoUrl ?? null;
  const name = appearance?.churchName ?? 'Kahal';
  const initial = (name.trim()[0] ?? 'K').toUpperCase();
  return (
    <div className={clsx('flex flex-col items-center gap-[2.4cqw]', light ? 'text-[#2a1606]' : 'text-white')}>
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt="" className="max-h-[22cqh] max-w-[34cqw] object-contain drop-shadow-[0_0.6cqw_2cqw_rgb(0_0_0/0.45)]" draggable={false} />
      ) : (
        <span
          className={clsx('font-display flex size-[13cqw] items-center justify-center rounded-full border-[0.35cqw] text-[6.5cqw] font-semibold', light ? 'border-[#2a1606]/60' : 'border-white/70')}
          aria-hidden
        >
          {initial}
        </span>
      )}
      {name.trim() && <span className="font-display text-[2.2cqw] font-medium tracking-[0.4em] uppercase opacity-90">{name}</span>}
    </div>
  );
}

function BackgroundLayer({ appearance }: { appearance: Appearance | undefined }) {
  const custom = appearance?.backgroundMedia;
  if (custom?.kind === 'VIDEO') {
    return (
      <video
        key={custom.id}
        src={custom.url}
        className="absolute top-1/2 left-1/2 h-[104%] w-[104%] max-w-none -translate-x-1/2 -translate-y-1/2 object-cover"
        muted
        loop
        autoPlay
        playsInline
        aria-hidden
      />
    );
  }
  if (custom) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={custom.url} alt="" className="absolute inset-0 h-full w-full object-cover" aria-hidden draggable={false} />;
  }
  const bg = backgroundById(appearance?.background ?? 'violeta');
  return (
    <div className={clsx('absolute inset-0', `proj-bg-${bg.id}`)} aria-hidden>
      {bg.canvas && <AnimatedBackground kind={bg.canvas} />}
    </div>
  );
}

/** Partículas o estrellas en un canvas. Con movimiento reducido dibuja un solo cuadro. */
function AnimatedBackground({ kind }: { kind: 'particles' | 'stars' }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const count = kind === 'stars' ? 160 : 60;
    // Posiciones relativas (0 a 1): el dibujo se adapta a cualquier tamaño.
    const dots = Array.from({ length: count }, () => ({
      x: Math.random(),
      y: Math.random(),
      r: kind === 'stars' ? Math.random() * 1.2 + 0.3 : Math.random() * 2.4 + 0.8,
      vx: (Math.random() - 0.5) * 0.00012,
      vy: kind === 'stars' ? 0 : -(Math.random() * 0.00018 + 0.00004),
      phase: Math.random() * Math.PI * 2,
    }));
    let raf = 0;
    const resize = () => {
      const { width, height } = canvas.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.max(1, width * dpr);
      canvas.height = Math.max(1, height * dpr);
    };
    const draw = (t: number) => {
      const { width, height } = canvas;
      const unit = Math.max(1, width / 900);
      ctx.clearRect(0, 0, width, height);
      for (const d of dots) {
        if (!reduced) {
          d.x = (d.x + d.vx + 1) % 1;
          d.y = (d.y + d.vy + 1) % 1;
        }
        const twinkle = kind === 'stars' ? 0.45 + 0.55 * Math.abs(Math.sin(t / 900 + d.phase)) : 0.55;
        ctx.beginPath();
        ctx.arc(d.x * width, d.y * height, d.r * unit, 0, Math.PI * 2);
        ctx.fillStyle = kind === 'stars' ? `rgba(255,255,255,${twinkle})` : `rgba(196,181,253,${twinkle * 0.7})`;
        ctx.fill();
      }
      if (!reduced) raf = requestAnimationFrame(draw);
    };
    resize();
    const observer = new ResizeObserver(() => {
      resize();
      if (reduced) draw(0);
    });
    observer.observe(canvas);
    raf = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
    };
  }, [kind]);
  return <canvas ref={ref} className="absolute inset-0 h-full w-full" />;
}

function VideoLayer({ video, title }: { video: VideoSource; title: string }) {
  const local = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    const el = local.current;
    if (!el || video.role !== 'master') return;
    if (video.paused) el.pause();
    else void el.play().catch(() => {});
  }, [video.paused, video.role, video.src]);

  if (video.role === 'mirror') {
    const pct = video.duration ? Math.min(100, ((video.time ?? 0) / video.duration) * 100) : 0;
    return (
      <div className="absolute inset-0 flex flex-col items-center justify-center gap-[2cqw] bg-black text-white">
        <Play className="size-[8cqw] opacity-80" />
        <p className="font-display max-w-[80%] truncate text-[3.2cqw] font-medium">{title}</p>
        <div className="h-[0.8cqw] w-[50%] overflow-hidden rounded-full bg-white/20">
          <div className="h-full bg-white/80 transition-[width] duration-300" style={{ width: `${pct}%` }} />
        </div>
      </div>
    );
  }

  return (
    <video
      key={video.src}
      ref={(el) => {
        local.current = el;
        if (typeof video.ref === 'function') video.ref(el);
        else if (video.ref) (video.ref as { current: HTMLVideoElement | null }).current = el;
      }}
      src={video.src}
      className="absolute inset-0 h-full w-full bg-black object-contain"
      autoPlay
      playsInline
      onTimeUpdate={(e) => video.onProgress?.(e.currentTarget.currentTime, e.currentTarget.duration)}
      onLoadedMetadata={(e) => video.onProgress?.(e.currentTarget.currentTime, e.currentTarget.duration)}
      onEnded={video.onEnded}
      onError={video.onError}
    />
  );
}
