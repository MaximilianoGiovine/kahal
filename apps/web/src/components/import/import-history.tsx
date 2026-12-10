'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Undo2 } from 'lucide-react';
import { useState } from 'react';
import { ConfirmDialog } from '@/components/dialog';
import { Badge, Button, Card, CardHeader } from '@/components/ui';
import { api } from '@/lib/api';
import { dateTime, fullName } from '@/lib/format';
import { useAction } from '@/lib/hooks';
import { importSummary, plural, type ImportRecord } from '@/lib/imports';
import { toast } from 'sonner';

/** Planillas ya importadas, con la opción de deshacerlas. */
export function ImportHistory() {
  const qc = useQueryClient();
  const { data = [] } = useQuery({ queryKey: ['imports', 'history'], queryFn: () => api<ImportRecord[]>('/imports') });
  const [undoing, setUndoing] = useState<ImportRecord | null>(null);
  const undo = useAction((id: string) => api<{ members: number; transactions: number; kept: number }>(`/imports/${id}`, { method: 'DELETE' }), {
    onSuccess: ({ kept }) => {
      setUndoing(null);
      qc.invalidateQueries();
      toast.success(kept ? `Importación deshecha. Se ${kept === 1 ? 'conservó 1 ficha que ya se usa' : `conservaron ${plural(kept, 'ficha', 'fichas')} que ya se usan`}.` : 'Importación deshecha');
    },
  });
  if (!data.length) return null;
  return (
    <Card className="mt-6">
      <CardHeader title="Planillas importadas" />
      <ul className="divide-y divide-border">
        {data.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">{r.fileName}</p>
              <p className="text-xs text-muted">
                {importSummary(r)} · {dateTime(r.createdAt)}
                {r.user && ` · ${fullName(r.user)}`}
              </p>
            </div>
            {r.undoneAt ? (
              <Badge>Deshecha</Badge>
            ) : (
              r.canUndo && (
                <Button variant="secondary" size="sm" onClick={() => setUndoing(r)}>
                  <Undo2 className="size-4" /> Deshacer
                </Button>
              )
            )}
          </li>
        ))}
      </ul>
      <ConfirmDialog
        open={!!undoing}
        onClose={() => setUndoing(null)}
        onConfirm={() => undoing && undo.mutate(undoing.id)}
        loading={undo.isPending}
        danger
        title="Deshacer importación"
        confirmLabel="Deshacer"
        message={
          undoing && (
            <div className="space-y-2">
              <p>
                Se eliminará lo que se agregó con “{undoing.fileName}”, junto con los cambios que le hayas hecho después.
              </p>
              <p>Se conservan las fichas de quienes ya tienen cuenta, lideran un ministerio o tienen otros movimientos.{undoing.updated > 0 && ' Los datos que se completaron en fichas que ya existían no se quitan.'}</p>
            </div>
          )
        }
      />
    </Card>
  );
}
