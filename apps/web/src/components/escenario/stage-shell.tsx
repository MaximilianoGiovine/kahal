'use client';

import { useEffect, type ReactNode } from 'react';
import { ErrorState, Loading } from '@/components/ui';
import { ApiError, keepSessionAlive } from '@/lib/api';
import { hasPermission } from '@/lib/permissions';
import { useMe } from '@/lib/session';

/** Sesión y color de la iglesia para las pantallas de Escenario, sin el menú lateral. */
export function StageShell({ children }: { children: ReactNode }) {
  const { data: me, isLoading, error, refetch } = useMe();
  const unauthorized = error instanceof ApiError && error.status === 401;

  useEffect(() => {
    if (unauthorized) window.location.replace(`/login?expired=1&next=${encodeURIComponent(window.location.pathname)}`);
  }, [unauthorized]);

  useEffect(keepSessionAlive, []);

  useEffect(() => {
    const color = me?.church?.primaryColor;
    if (color) document.documentElement.style.setProperty('--accent', color);
  }, [me]);

  if (error && !unauthorized) {
    return (
      <div className="flex min-h-dvh items-center justify-center">
        <ErrorState error={error} onRetry={() => refetch()} />
      </div>
    );
  }
  if (isLoading || !me) {
    return (
      <div className="flex min-h-dvh items-center justify-center">
        <Loading />
      </div>
    );
  }
  if (!hasPermission(me, 'WORSHIP_VIEW', 'WORSHIP_OPERATE', 'WORSHIP_MANAGE')) {
    return (
      <div className="flex min-h-dvh items-center justify-center p-6 text-center">
        <div>
          <p className="font-display text-lg font-semibold">No tienes acceso a Escenario</p>
          <p className="mt-1 text-sm text-muted">Pide a quien administra tu iglesia que te asigne un rol con acceso a Escenario.</p>
        </div>
      </div>
    );
  }
  return <>{children}</>;
}
