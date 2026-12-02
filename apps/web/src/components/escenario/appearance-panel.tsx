'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { Check, ImagePlus, Video, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Button, Field, Input } from '@/components/ui';
import { api } from '@/lib/api';
import { MEDIA_ACCEPT, qk, uploadMedia, type Appearance, type Media } from '@/lib/escenario/api';
import { BACKGROUNDS } from '@/lib/escenario/backgrounds';

/** Fondo de la proyección (común a todas las canciones), nombre de la iglesia y logo. */
export function AppearancePanel({ appearance }: { appearance: Appearance }) {
  const qc = useQueryClient();
  const [name, setName] = useState(appearance.churchName);
  const [uploading, setUploading] = useState<{ what: 'background' | 'logo'; progress: number } | null>(null);
  const bgInput = useRef<HTMLInputElement>(null);
  const logoInput = useRef<HTMLInputElement>(null);
  const { data: backgrounds = [] } = useQuery({ queryKey: qk.media('BACKGROUND'), queryFn: () => api<Media[]>('/worship/media', { query: { purpose: 'BACKGROUND' } }) });

  useEffect(() => setName(appearance.churchName), [appearance.churchName]);

  const refresh = () => {
    qc.invalidateQueries({ queryKey: qk.appearance });
    qc.invalidateQueries({ queryKey: ['worship', 'bundle'] });
  };

  const save = async (body: { background?: string; churchName?: string; logoId?: string | null }) => {
    try {
      const next = await api<Appearance>('/worship/appearance', { method: 'PUT', body });
      qc.setQueryData(qk.appearance, next);
      refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'No se pudo guardar');
    }
  };

  const upload = async (file: File, what: 'background' | 'logo') => {
    setUploading({ what, progress: 0 });
    try {
      const media = await uploadMedia(file, what === 'background' ? 'BACKGROUND' : 'LOGO', (progress) => setUploading({ what, progress }));
      if (what === 'background') {
        qc.invalidateQueries({ queryKey: qk.media('BACKGROUND') });
        await save({ background: `media:${media.id}` });
      } else await save({ logoId: media.id });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'No se pudo subir el archivo');
    } finally {
      setUploading(null);
    }
  };

  const removeBackground = async (media: Media) => {
    try {
      await api(`/worship/media/${media.id}`, { method: 'DELETE' });
      qc.invalidateQueries({ queryKey: qk.media('BACKGROUND') });
      refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'No se pudo quitar el fondo');
    }
  };

  const saveName = () => {
    if (name.trim() !== appearance.churchName) void save({ churchName: name.trim() });
  };

  return (
    <div className="space-y-5">
      <div>
        <p className="mb-2 text-sm font-medium">Fondo</p>
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
          {BACKGROUNDS.map((bg) => (
            <Tile key={bg.id} active={appearance.background === bg.id} label={bg.name} onClick={() => save({ background: bg.id })}>
              <div className={clsx('absolute inset-0', `proj-bg-${bg.id}`)} />
            </Tile>
          ))}
          {backgrounds.map((m) => (
            <Tile key={m.id} active={appearance.background === `media:${m.id}`} label={m.name} onClick={() => save({ background: `media:${m.id}` })} onRemove={() => removeBackground(m)}>
              {m.kind === 'VIDEO' ? (
                <>
                  <video src={m.url} muted playsInline preload="metadata" className="absolute inset-0 h-full w-full object-cover" />
                  <Video className="absolute top-1.5 left-1.5 size-3.5 text-white drop-shadow" />
                </>
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={m.url} alt="" className="absolute inset-0 h-full w-full object-cover" />
              )}
            </Tile>
          ))}
        </div>
        <Button variant="secondary" size="sm" className="mt-3" onClick={() => bgInput.current?.click()} loading={uploading?.what === 'background'}>
          <ImagePlus className="size-4" />
          {uploading?.what === 'background' ? `Subiendo ${Math.round(uploading.progress * 100)} %` : 'Usar mi propia imagen o video de fondo'}
        </Button>
        <input
          ref={bgInput}
          type="file"
          accept={MEDIA_ACCEPT.BACKGROUND}
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void upload(file, 'background');
            e.target.value = '';
          }}
        />
      </div>

      <Field label="Nombre de la iglesia" hint="Aparece debajo del logo. Déjalo vacío para ocultarlo.">
        <Input value={name} onChange={(e) => setName(e.target.value)} onBlur={saveName} onKeyDown={(e) => e.key === 'Enter' && saveName()} maxLength={80} />
      </Field>

      <div>
        <p className="mb-2 text-sm font-medium">Logo</p>
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex size-14 items-center justify-center overflow-hidden rounded-xl border border-border bg-surface-2">
            {appearance.logo || appearance.churchLogoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={appearance.logo?.url ?? appearance.churchLogoUrl!} alt="" className="max-h-full max-w-full object-contain" />
            ) : (
              <span className="font-display text-lg font-semibold text-muted">{(appearance.churchName.trim()[0] ?? 'K').toUpperCase()}</span>
            )}
          </div>
          <Button variant="secondary" size="sm" onClick={() => logoInput.current?.click()} loading={uploading?.what === 'logo'}>
            {appearance.logo ? 'Cambiar logo' : 'Importar logo'}
          </Button>
          {appearance.logo && (
            <Button variant="ghost" size="sm" onClick={() => save({ logoId: null })}>
              Quitar
            </Button>
          )}
          <span className="w-full text-xs text-muted">
            PNG, SVG o JPG. {appearance.logo ? '' : appearance.churchLogoUrl ? 'Mientras tanto se usa el logo de tu iglesia en Kahal.' : 'Sin logo se muestra la inicial del nombre.'}
          </span>
        </div>
        <input
          ref={logoInput}
          type="file"
          accept={MEDIA_ACCEPT.LOGO}
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void upload(file, 'logo');
            e.target.value = '';
          }}
        />
      </div>
    </div>
  );
}

function Tile({ active, label, onClick, onRemove, children }: { active: boolean; label: string; onClick: () => void; onRemove?: () => void; children: React.ReactNode }) {
  return (
    <div className="group relative">
      <button
        onClick={onClick}
        title={label}
        className={clsx('relative block aspect-video w-full overflow-hidden rounded-xl border-2 transition', active ? 'border-accent shadow-glow' : 'border-transparent hover:border-border')}
      >
        {children}
        <span className="absolute inset-x-0 bottom-0 truncate bg-black/45 px-1.5 py-0.5 text-left text-[11px] font-medium text-white">{label}</span>
        {active && (
          <span className="absolute top-1.5 right-1.5 rounded-full bg-accent p-0.5 text-white">
            <Check className="size-3" />
          </span>
        )}
      </button>
      {onRemove && (
        <button
          onClick={onRemove}
          className="absolute -top-1.5 -right-1.5 hidden rounded-full border border-border bg-surface-solid p-0.5 text-muted shadow group-hover:block hover:text-danger focus:block [@media(pointer:coarse)]:block"
          aria-label={`Quitar ${label}`}
        >
          <X className="size-3.5" />
        </button>
      )}
    </div>
  );
}
