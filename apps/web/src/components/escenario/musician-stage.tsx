'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { ArrowLeft, Check, Maximize2, Megaphone, Minimize2, Pencil, Plus, Send, Trash2, Wifi, WifiOff } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Dialog } from '@/components/dialog';
import { ThemeToggle } from '@/components/theme-toggle';
import { Button, ErrorState, Input, Loading } from '@/components/ui';
import { api } from '@/lib/api';
import { qk, type TeamMessage } from '@/lib/escenario/api';
import { toLiveItems, useBundle, useLiveFeed, useSettledLive, useStageSettings, useWakeLock } from '@/lib/escenario/hooks';
import { clampState, MESSAGE_MAX, MESSAGE_MS } from '@/lib/escenario/live';
import { useMe } from '@/lib/session';
import { StageToolbar, StageView } from './stage-view';

/**
 * Vista de los músicos: la canción completa con la parte que maneja el operador resaltada, y avisos al resto del equipo.
 * Se usa dentro de la app (Escenario → Servicios → Abrir) y en la ruta sin menú. Puede ocupar toda la pantalla
 * sin salir de Kahal.
 */
export function MusicianStage({ serviceId, standalone = false }: { serviceId: string; standalone?: boolean }) {
  const settings = useStageSettings();
  const { data: me } = useMe();
  const [team, setTeam] = useState<TeamMessage | null>(null);
  const onMessage = useCallback((m: TeamMessage) => setTeam(m), []);
  const { snapshot, connected } = useLiveFeed(serviceId, true, { onMessage });
  const { data: latest, error, refetch } = useBundle(serviceId);
  const container = useRef<HTMLDivElement>(null);
  const [full, setFull] = useState(false);
  useWakeLock();

  useEffect(() => {
    if (snapshot && latest && snapshot.rev !== latest.rev) void refetch();
  }, [snapshot?.rev, latest?.rev]); // eslint-disable-line react-hooks/exhaustive-deps
  const { bundle, state: liveState } = useSettledLive(latest, snapshot);

  // El aviso de un compañero se ve 6 segundos.
  useEffect(() => {
    if (!team) return;
    const t = setTimeout(() => setTeam(null), MESSAGE_MS);
    return () => clearTimeout(t);
  }, [team]);

  // Pantalla completa del dispositivo cuando el navegador la permite; si no (iPhone), ocupa toda la ventana.
  const enter = () => {
    setFull(true);
    void container.current?.requestFullscreen?.().catch(() => {});
  };
  const exit = () => {
    setFull(false);
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
  };
  useEffect(() => {
    const onChange = () => !document.fullscreenElement && setFull(false);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  const items = useMemo(() => toLiveItems(bundle?.service.items ?? []), [bundle]);

  if (error) return <ErrorState error={error} onRetry={() => refetch()} />;
  if (!bundle) return <Loading />;

  const state = clampState(items, liveState);
  const source = bundle.service.items[state.itemIndex];
  const song = source?.kind === 'song' ? source.song : null;

  return (
    <div ref={container} className={clsx(full ? 'fixed inset-0 z-50 overflow-y-auto bg-bg px-3 pt-3 sm:px-6' : '', 'flex flex-col')}>
      <div className={clsx('mx-auto flex w-full flex-col', full || standalone ? 'max-w-4xl' : '')}>
        <header className="glass sticky top-2 z-20 flex flex-wrap items-center gap-2 rounded-2xl px-3 py-2">
          {!full && (
            <Link href="/app/escenario" className="rounded-lg p-1.5 text-muted hover:bg-surface-2 hover:text-fg" aria-label="Volver a Escenario">
              <ArrowLeft className="size-4" />
            </Link>
          )}
          <div className="mr-auto min-w-0">
            <p className="text-xs text-subtle">Músicos</p>
            <p className="font-display truncate text-sm font-semibold">{bundle.service.name}</p>
          </div>
          <span className={clsx('inline-flex items-center gap-1 text-xs', connected ? 'text-success' : 'text-warning')}>
            {connected ? <Wifi className="size-3.5" /> : <WifiOff className="size-3.5" />}
            {connected ? (snapshot ? 'En vivo' : 'Esperando al operador') : 'Reconectando…'}
          </span>
          {standalone && <ThemeToggle />}
          <Button variant="secondary" size="sm" onClick={full ? exit : enter} title={full ? 'Salir de pantalla completa' : 'Pantalla completa'}>
            {full ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
            <span className="hidden sm:inline">{full ? 'Salir' : 'Pantalla completa'}</span>
          </Button>
          <StageToolbar settings={settings} songId={song?.id} songKey={song?.key} className="w-full justify-center sm:w-auto" />
        </header>

        <div className="relative">
          {team && (
            <div className="proj-fade sticky top-32 z-30 mt-3 -mb-12 flex items-center justify-center gap-2 rounded-xl border border-info/50 bg-surface-solid px-4 py-3 text-center font-semibold shadow-lg" role="status">
              <Megaphone className="size-4 shrink-0 text-info" />
              <span className="text-muted">{team.userId === me?.id ? 'Tú' : team.name}:</span> {team.text}
            </div>
          )}
          <StageView items={items} serviceItems={bundle.service.items} state={state} settings={settings} className="mt-4" />
        </div>

        {/* En el teléfono, dentro de la app, deja lugar a la barra de navegación inferior. */}
        <TeamComposer serviceId={serviceId} className={full || standalone ? 'bottom-2' : 'bottom-24 lg:bottom-2'} />
      </div>
    </div>
  );
}

/** Avisos al resto del equipo y al operador: los rápidos de cada músico y uno libre. */
function TeamComposer({ serviceId, className }: { serviceId: string; className?: string }) {
  const { data } = useQuery({ queryKey: qk.quickMessages, queryFn: () => api<{ messages: string[] }>('/worship/quick-messages') });
  const [other, setOther] = useState(false);
  const [text, setText] = useState('');
  const [editing, setEditing] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (!feedback) return;
    const t = setTimeout(() => setFeedback(null), 2500);
    return () => clearTimeout(t);
  }, [feedback]);

  // En pantalla completa los avisos emergentes de la app no se ven: la confirmación va aquí mismo.
  const send = async (value: string) => {
    const clean = value.trim();
    if (!clean || sending) return;
    setSending(true);
    try {
      await api(`/worship/live/${serviceId}/messages`, { method: 'POST', body: { text: clean } });
      setFeedback({ ok: true, text: `Enviado: ${clean}` });
      setText('');
      setOther(false);
    } catch (e) {
      setFeedback({ ok: false, text: e instanceof Error ? e.message : 'No se pudo enviar' });
    } finally {
      setSending(false);
    }
  };

  return (
    <div className={clsx('glass sticky z-20 mt-4 mb-2 rounded-2xl p-2.5', className)}>
      <div className="flex items-center gap-2">
        <span className="hidden shrink-0 text-xs font-medium text-muted sm:inline">Avisar al equipo</span>
        <div className="flex min-w-0 flex-1 gap-1.5 overflow-x-auto">
          {(data?.messages ?? []).map((m) => (
            <button
              key={m}
              onClick={() => send(m)}
              disabled={sending}
              className="shrink-0 rounded-full border border-border bg-surface-2 px-3 py-1.5 text-sm font-medium whitespace-nowrap transition hover:bg-surface-3 disabled:opacity-60"
            >
              {m}
            </button>
          ))}
        </div>
        <button onClick={() => setOther((v) => !v)} className={clsx('shrink-0 rounded-lg p-2 hover:bg-surface-2', other ? 'text-fg' : 'text-muted')} aria-label="Escribir otro aviso" title="Escribir otro aviso">
          <Plus className="size-4" />
        </button>
        <button onClick={() => setEditing(true)} className="shrink-0 rounded-lg p-2 text-muted hover:bg-surface-2 hover:text-fg" aria-label="Editar mis avisos rápidos" title="Editar mis avisos rápidos">
          <Pencil className="size-4" />
        </button>
      </div>
      {other && (
        <form
          className="mt-2 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void send(text);
          }}
        >
          <Input value={text} onChange={(e) => setText(e.target.value)} maxLength={MESSAGE_MAX} placeholder="Otro aviso" className="h-9" autoFocus aria-label="Otro aviso" />
          <Button type="submit" size="sm" className="h-9" disabled={!text.trim()} loading={sending} aria-label="Enviar aviso">
            <Send className="size-4" />
          </Button>
        </form>
      )}
      {feedback && (
        <p className={clsx('mt-1.5 flex items-center gap-1 px-1 text-xs', feedback.ok ? 'text-success' : 'text-danger')} role="status">
          {feedback.ok && <Check className="size-3.5" />}
          {feedback.text}
        </p>
      )}
      <QuickMessagesEditor open={editing} onClose={() => setEditing(false)} messages={data?.messages ?? []} />
    </div>
  );
}

const MAX_QUICK = 12;

function QuickMessagesEditor({ open, onClose, messages }: { open: boolean; onClose: () => void; messages: string[] }) {
  const qc = useQueryClient();
  const [list, setList] = useState<string[]>(messages);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setList(messages.length ? messages : ['']);
      setError('');
    }
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async () => {
    setSaving(true);
    try {
      const next = await api<{ messages: string[] }>('/worship/quick-messages', { method: 'PUT', body: { messages: list.map((m) => m.trim()).filter(Boolean) } });
      qc.setQueryData(qk.quickMessages, next);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudieron guardar');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="sm"
      title="Mis avisos rápidos"
      description="Quedan listos para mandarlos con un toque durante el culto. Los ven tus compañeros y el operador."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button onClick={save} loading={saving}>
            Guardar
          </Button>
        </>
      }
    >
      <div className="space-y-2">
        {list.map((m, i) => (
          <div key={i} className="flex gap-2">
            <Input value={m} maxLength={MESSAGE_MAX} onChange={(e) => setList((l) => l.map((x, j) => (j === i ? e.target.value : x)))} placeholder="Por ejemplo: Bajen la batería" aria-label={`Aviso ${i + 1}`} />
            <Button variant="ghost" size="sm" className="h-10" onClick={() => setList((l) => l.filter((_, j) => j !== i))} aria-label="Quitar">
              <Trash2 className="size-4" />
            </Button>
          </div>
        ))}
        {list.length < MAX_QUICK && (
          <Button variant="secondary" size="sm" onClick={() => setList((l) => [...l, ''])}>
            <Plus className="size-4" />
            Agregar aviso
          </Button>
        )}
        {error && <p className="text-sm text-danger">{error}</p>}
      </div>
    </Dialog>
  );
}
