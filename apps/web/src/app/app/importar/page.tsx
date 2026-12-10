'use client';

import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { AlertTriangle, CheckCircle2, FileSpreadsheet, Loader2, ShieldCheck, Sparkles, Undo2 } from 'lucide-react';
import { useRef, useState, type DragEvent } from 'react';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/dialog';
import { ImportHistory } from '@/components/import/import-history';
import { TableCard } from '@/components/import/table-card';
import { ValuesCard } from '@/components/import/values-card';
import { Button, ButtonLink, Card, ErrorState, Loading, PageHeader, Select, Stat } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { dateTime, money, number } from '@/lib/format';
import { IMPORT_EXTENSIONS, IMPORT_MAX_BYTES, importForm, importSummary, NO_OPTIONS, plural, type ImportAnalysis, type ImportOptions, type ImportResult, type ImportRow, type TableOptions } from '@/lib/imports';
import { can } from '@/lib/permissions';
import { useSession } from '@/lib/session';
import type { Currency } from '@/lib/types';

export default function ImportPage() {
  const { me, church } = useSession();
  const [picked, setPicked] = useState<{ file: File; id: number; churchId?: string } | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);

  if (!can.importData(me)) return <ErrorState error={new Error('No tienes permisos para importar planillas')} />;
  // Si el super admin cambia de iglesia, lo revisado ya no vale.
  const current = picked && picked.churchId === church?.id ? picked : null;
  return (
    <>
      <PageHeader title="Importar planilla" description="Pasa a Kahal los miembros y las finanzas que llevas en Excel." />
      {result ? (
        <Done result={result} onAgain={() => setResult(null)} />
      ) : current ? (
        <Review
          key={current.id}
          file={current.file}
          fileId={current.id}
          onCancel={() => setPicked(null)}
          onDone={(r) => {
            setPicked(null);
            setResult(r);
          }}
        />
      ) : (
        <>
          <Picker onPick={(file) => setPicked({ file, id: Date.now(), churchId: church?.id })} />
          <ImportHistory />
        </>
      )}
    </>
  );
}

function Picker({ onPick }: { onPick: (file: File) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  function choose(file?: File) {
    if (!file) return;
    const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
    if (!IMPORT_EXTENSIONS.includes(ext)) return toast.error('Elige una planilla de Excel (.xlsx o .xls), LibreOffice (.ods) o un archivo CSV');
    if (file.size > IMPORT_MAX_BYTES) return toast.error('La planilla supera los 10 MB. Quita las imágenes o divídela en varios archivos');
    onPick(file);
  }

  return (
    <Card className="p-5 sm:p-6">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e: DragEvent) => {
          e.preventDefault();
          setDragging(false);
          choose(e.dataTransfer.files[0]);
        }}
        className={clsx('rounded-2xl border-2 border-dashed px-4 py-12 text-center transition', dragging ? 'border-accent bg-accent-soft' : 'border-border bg-surface-2')}
      >
        <FileSpreadsheet className="mx-auto size-8 text-accent-ink" />
        <p className="mt-3 font-medium">Arrastra tu planilla aquí</p>
        <p className="mt-1 text-sm text-muted">Excel, LibreOffice o CSV, de hasta 10 MB</p>
        <Button className="mt-4" onClick={() => input.current?.click()}>
          Elegir archivo
        </Button>
        <input
          ref={input}
          type="file"
          accept={IMPORT_EXTENSIONS.map((e) => `.${e}`).join(',')}
          className="hidden"
          onChange={(e) => {
            choose(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
      </div>
      <ul className="mt-6 grid gap-5 text-sm sm:grid-cols-3">
        {[
          { icon: Sparkles, title: 'No hace falta ordenarla', text: 'Kahal reconoce las columnas, los títulos y los totales, con una o varias hojas.' },
          { icon: ShieldCheck, title: 'Revisas antes de guardar', text: 'Ves qué se entendió y corriges lo necesario. No se agrega lo que ya está registrado.' },
          { icon: Undo2, title: 'Se puede deshacer', text: 'Si algo no quedó bien, eliminas lo importado con un clic. El archivo no se guarda.' },
        ].map(({ icon: Icon, title, text }) => (
          <li key={title} className="flex gap-3">
            <Icon className="mt-0.5 size-5 shrink-0 text-accent-ink" />
            <div>
              <p className="font-medium">{title}</p>
              <p className="mt-0.5 text-muted">{text}</p>
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function Review({ file, fileId, onCancel, onDone }: { file: File; fileId: number; onCancel: () => void; onDone: (r: ImportResult) => void }) {
  const qc = useQueryClient();
  const [options, setOptions] = useState<ImportOptions>(NO_OPTIONS);
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);

  const { data, error, isFetching, refetch } = useQuery({
    queryKey: ['imports', 'analysis', fileId, options],
    queryFn: () => api<ImportAnalysis>('/imports/analyze', { method: 'POST', body: importForm(file, options) }),
    placeholderData: keepPreviousData,
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
    refetchOnReconnect: false,
  });

  const setTable = (id: string, patch: Partial<TableOptions>) => setOptions((o) => ({ ...o, tables: { ...o.tables, [id]: { ...o.tables[id], ...patch } } }));
  const toggle = (row: ImportRow, include: boolean) =>
    setOptions((o) => {
      const without = (list: string[]) => list.filter((k) => k !== row.key);
      if (!include) return { ...o, exclude: [...without(o.exclude), row.key], force: without(o.force) };
      const repeated = row.action === 'duplicate' || row.action === 'merged';
      return { ...o, exclude: without(o.exclude), force: repeated ? [...without(o.force), row.key] : o.force };
    });

  async function commit() {
    if (!data) return;
    setSaving(true);
    try {
      const result = await api<ImportResult>('/imports', { method: 'POST', body: importForm(file, options, data.fingerprint) });
      // Toca miembros, finanzas, estados, inicio…: se vuelve a pedir todo.
      qc.invalidateQueries({ predicate: (q) => q.queryKey[1] !== 'analysis' });
      onDone(result);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'No se pudo importar la planilla');
      setConfirming(false);
      if (e instanceof ApiError && e.status === 409) refetch();
    } finally {
      setSaving(false);
    }
  }

  if (!data) {
    if (error) {
      return (
        <Card>
          <ErrorState error={error} />
          <div className="-mt-8 pb-10 text-center">
            <Button variant="secondary" onClick={onCancel}>
              Elegir otro archivo
            </Button>
          </div>
        </Card>
      );
    }
    return (
      <Card>
        <Loading label={`Interpretando ${file.name}…`} />
      </Card>
    );
  }

  const { members: m, transactions: t } = data.summary;
  const totals = { members: m.create, updated: m.update, transactions: t.create };
  const problems = m.error + t.error;
  const nothing = !m.create && !m.update && !t.create;
  const known = m.duplicate + m.update;
  const setDuplicates = (v: string) => setOptions((o) => ({ ...o, duplicates: v as ImportOptions['duplicates'] }));

  return (
    <div className="space-y-6 pb-20 lg:pb-0">
      <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
        <p className="flex min-w-0 items-center gap-2.5 text-sm font-medium">
          <FileSpreadsheet className="size-5 shrink-0 text-accent-ink" />
          <span className="truncate">{file.name}</span>
        </p>
        <Button variant="secondary" size="sm" onClick={onCancel}>
          Elegir otro archivo
        </Button>
      </Card>

      {data.previousImport && (
        <Card className="flex gap-3 p-4 text-sm">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" />
          <p>Ya importaste este mismo archivo el {dateTime(data.previousImport)}. Lo que sigue en Kahal no se vuelve a agregar.</p>
        </Card>
      )}

      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <Stat label="Personas nuevas" value={number(m.create)} hint={data.summary.families ? plural(data.summary.families, 'familia nueva', 'familias nuevas') : undefined} />
        <Stat label="Personas que ya están" value={number(known)} hint={m.update ? `${number(m.update)} se completan` : known ? 'No se modifican' : undefined} />
        <Stat
          label="Movimientos"
          value={number(t.create)}
          hint={Object.entries(data.summary.totals)
            .map(([c, x]) => `+${money(x.income, c as Currency, { compact: true })} −${money(x.expense, c as Currency, { compact: true })}`)
            .join(' · ')}
        />
        <Stat label="Filas con problemas" value={<span className={clsx(problems > 0 && 'text-danger')}>{number(problems)}</span>} hint={problems ? 'No se importan si no las resuelves' : 'Todo se entendió'} />
      </div>

      {known > 0 && (
        <Card className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm">Para las personas que ya están en Kahal:</p>
          <Select value={options.duplicates} onChange={(e) => setDuplicates(e.target.value)} className="sm:w-80" aria-label="Personas que ya están en Kahal">
            <option value="skip">Dejar su ficha como está</option>
            <option value="complete">Completar solo los datos que les faltan</option>
          </Select>
        </Card>
      )}

      {error && (
        <Card>
          <ErrorState error={error} onRetry={() => refetch()} />
        </Card>
      )}

      {data.tables.map((table) => (
        <TableCard key={table.id} table={table} analysis={data} onChange={(patch) => setTable(table.id, patch)} onToggle={toggle} />
      ))}
      <ValuesCard analysis={data} onChange={(key, target) => setOptions((o) => ({ ...o, values: { ...o.values, [key]: target } }))} />

      <div className="sticky bottom-24 z-20 lg:bottom-4">
        <Card className="glass-strong flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="flex items-center gap-2 text-sm">
            {isFetching && <Loader2 className="size-4 animate-spin text-muted" />}
            {isFetching ? 'Actualizando…' : nothing ? 'No hay nada para importar.' : `Se importan ${importSummary(totals)}.`}
          </p>
          <Button onClick={() => setConfirming(true)} disabled={isFetching || !!error || nothing}>
            Importar
          </Button>
        </Card>
      </div>

      <ConfirmDialog
        open={confirming}
        onClose={() => !saving && setConfirming(false)}
        onConfirm={commit}
        loading={saving || isFetching}
        title="Importar a Kahal"
        confirmLabel={saving ? 'Importando…' : 'Importar'}
        message={
          <div className="space-y-2">
            <p>Se van a guardar {importSummary(totals)}.</p>
            {problems > 0 && <p>{plural(problems, 'fila queda', 'filas quedan')} afuera porque no se pudieron entender.</p>}
            <p>Después puedes deshacer la importación desde esta misma pantalla.</p>
          </div>
        }
      />
    </div>
  );
}

function Done({ result, onAgain }: { result: ImportResult; onAgain: () => void }) {
  const { me } = useSession();
  return (
    <>
      <Card className="flex flex-col items-center px-6 py-14 text-center">
        <CheckCircle2 className="size-10 text-success" />
        <p className="font-display mt-4 text-lg font-semibold">Planilla importada</p>
        <p className="mt-1 text-sm text-muted">Se guardaron {importSummary(result)}.</p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          {result.members + result.updated > 0 && can.people(me) && <ButtonLink href="/app/miembros">Ver miembros</ButtonLink>}
          {result.transactions > 0 && can.financeRead(me) && <ButtonLink href="/app/finanzas/movimientos">Ver movimientos</ButtonLink>}
          <Button variant="secondary" onClick={onAgain}>
            Importar otra planilla
          </Button>
        </div>
      </Card>
      <ImportHistory />
    </>
  );
}
