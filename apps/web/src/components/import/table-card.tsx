'use client';

import clsx from 'clsx';
import { AlertTriangle, CheckCircle2, ChevronDown, Info } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Badge, Button, Card, Field, Input, Select, td, th } from '@/components/ui';
import { dayLabel, money, number } from '@/lib/format';
import { plural, type ImportAction, type ImportAnalysis, type ImportKind, type ImportRow, type ImportTable, type TableOptions } from '@/lib/imports';

const KIND_LABEL: Record<ImportKind, string> = { members: 'Miembros', finance: 'Movimientos de finanzas', ignore: 'No importar' };

const ACTION: Record<ImportAction, { label: string; tone: 'neutral' | 'accent' | 'success' | 'warning' | 'danger' }> = {
  create: { label: 'Nuevo', tone: 'success' },
  update: { label: 'Completa la ficha', tone: 'accent' },
  duplicate: { label: 'Ya está en Kahal', tone: 'neutral' },
  merged: { label: 'Repetida', tone: 'neutral' },
  error: { label: 'No se importa', tone: 'danger' },
  excluded: { label: 'Excluida', tone: 'neutral' },
};

const MONTHS = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
const FEW_ROWS = 8;

/** Una tabla de la planilla: cómo se interpretó, qué se puede corregir y qué se va a importar. */
export function TableCard({
  table,
  analysis,
  onChange,
  onToggle,
}: {
  table: ImportTable;
  analysis: ImportAnalysis;
  onChange: (patch: Partial<TableOptions>) => void;
  onToggle: (row: ImportRow, include: boolean) => void;
}) {
  const { kind, counts } = table;
  const importing = counts.create + counts.update;
  const kinds: ImportKind[] = ['members', 'finance', 'ignore'];
  return (
    <Card>
      <div className="flex flex-col gap-3 p-5 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h2 className="font-display truncate font-semibold">{table.sheet}</h2>
          <p className="mt-0.5 truncate text-sm text-muted">
            {table.title && `${table.title} · `}Filas {table.firstRow} a {table.lastRow}
          </p>
          {kind === 'ignore' ? (
            <p className="mt-2 text-sm text-muted">{table.reason ?? 'No se va a importar.'}</p>
          ) : (
            <div className="mt-2 flex flex-wrap gap-1.5">
              <Badge tone="success">{kind === 'members' ? plural(importing, 'persona', 'personas') : plural(importing, 'movimiento', 'movimientos')}</Badge>
              {counts.error > 0 && <Badge tone="danger">{number(counts.error)} con problemas</Badge>}
              {counts.duplicate > 0 && <Badge>{number(counts.duplicate)} ya en Kahal</Badge>}
              {counts.merged > 0 && <Badge>{plural(counts.merged, 'repetida', 'repetidas')}</Badge>}
              {counts.excluded > 0 && <Badge>{plural(counts.excluded, 'excluida', 'excluidas')}</Badge>}
            </div>
          )}
        </div>
        <label className="w-full shrink-0 sm:w-60">
          <span className="sr-only">Qué contiene {table.sheet}</span>
          <Select value={kind} onChange={(e) => onChange({ kind: e.target.value as ImportKind, columns: undefined, type: undefined })}>
            {kinds
              .filter((k) => k === 'ignore' || k === kind || analysis.permissions[k])
              .map((k) => (
                <option key={k} value={k}>
                  {KIND_LABEL[k]}
                </option>
              ))}
          </Select>
        </label>
      </div>

      {kind !== 'ignore' && (
        <div className="border-t border-border">
          <Notices table={table} />
          <Section title="Qué es cada columna" open={counts.create + counts.update + counts.duplicate === 0}>
            <Columns table={table} fields={analysis.fields[kind]} onChange={(columns) => onChange({ columns })} />
          </Section>
          <Section title="Ajustes de esta tabla" open={table.rows.some((r) => r.issues.some((i) => /en esta tabla|de esta tabla|para esta tabla/.test(i.text)))}>
            <Settings table={table} analysis={analysis} onChange={onChange} />
          </Section>
          <Rows table={table} onToggle={onToggle} />
          {table.skipped.length > 0 && (
            <Section title={plural(table.skipped.length, 'fila que no es un dato', 'filas que no son datos')}>
              <ul className="max-h-64 space-y-1.5 overflow-y-auto text-sm">
                {table.skipped.map((s) => (
                  <li key={s.row} className="flex gap-3">
                    <span className="tabular shrink-0 text-muted">Fila {s.row}</span>
                    <span className="min-w-0 flex-1 truncate">{s.text}</span>
                    <span className="shrink-0 text-muted">{s.reason}</span>
                  </li>
                ))}
              </ul>
            </Section>
          )}
        </div>
      )}
    </Card>
  );
}

function Section({ title, open, children }: { title: string; open?: boolean; children: ReactNode }) {
  return (
    <details open={open} className="group border-b border-border last:border-b-0">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-5 py-3 text-sm font-medium hover:bg-surface-2/50 [&::-webkit-details-marker]:hidden">
        {title}
        <ChevronDown className="size-4 text-muted transition group-open:rotate-180" />
      </summary>
      <div className="px-5 pt-1 pb-5">{children}</div>
    </details>
  );
}

function Notices({ table }: { table: ImportTable }) {
  const wrong = table.checks.filter((c) => !c.ok);
  const items: { icon: typeof Info; tone: string; text: string }[] = [
    ...table.warnings.map((text) => ({ icon: AlertTriangle, tone: 'text-warning', text })),
    ...wrong.slice(0, 5).map((c) => ({
      icon: AlertTriangle,
      tone: 'text-warning',
      text: `El total de la fila ${c.row} (${c.label}) dice ${number(c.expected)} y lo interpretado suma ${number(c.actual)}. Revisa si falta alguna fila.`,
    })),
    ...(table.checks.length && !wrong.length ? [{ icon: CheckCircle2, tone: 'text-success', text: 'Los totales de la planilla coinciden con lo interpretado.' }] : []),
    ...(table.opening ? [{ icon: Info, tone: 'text-muted', text: `La planilla empieza con un saldo de ${number(table.opening)}. No se importa como movimiento: puedes ponerlo como saldo inicial en Finanzas → Cuentas y categorías.` }] : []),
  ];
  if (!items.length) return null;
  return (
    <ul className="space-y-2 border-b border-border px-5 py-4 text-sm">
      {items.map(({ icon: Icon, tone, text }) => (
        <li key={text} className="flex gap-2.5">
          <Icon className={clsx('mt-0.5 size-4 shrink-0', tone)} />
          <span>{text}</span>
        </li>
      ))}
    </ul>
  );
}

function Columns({ table, fields, onChange }: { table: ImportTable; fields: { value: string; label: string }[]; onChange: (columns: Record<string, string>) => void }) {
  const manual = Object.fromEntries(table.columns.filter((c) => c.manual).map((c) => [c.col, c.field]));
  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {table.columns.map((c) => (
        <label key={c.col} className="flex min-w-0 flex-col gap-1.5">
          <span className="truncate text-sm font-medium">{c.header}</span>
          <Select value={c.field} onChange={(e) => onChange({ ...manual, [c.col]: e.target.value })} className={clsx(c.field === 'ignore' && 'text-muted')}>
            {fields.map((f) => (
              <option key={f.value} value={f.value}>
                {f.label}
              </option>
            ))}
          </Select>
          <span className="truncate text-xs text-muted">{c.samples.length ? `Por ejemplo: ${c.samples.join(', ')}` : 'Sin datos'}</span>
        </label>
      ))}
    </div>
  );
}

/** Campo de texto que avisa al salir: cada cambio vuelve a interpretar la planilla. */
function TextSetting({ value, onSave, ...props }: { value: string; onSave: (v: string) => void } & Omit<React.ComponentProps<'input'>, 'value' | 'defaultValue' | 'onBlur'>) {
  return <Input key={value} defaultValue={value} onBlur={(e) => e.target.value.trim() !== value && onSave(e.target.value.trim())} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} {...props} />;
}

const toInt = (v: string) => (/^\d+$/.test(v) ? Number(v) : undefined);

function Settings({ table, analysis, onChange }: { table: ImportTable; analysis: ImportAnalysis; onChange: (patch: Partial<TableOptions>) => void }) {
  const { settings: s, uses, kind } = table;
  const { refs } = analysis;
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
      <Field label="Fila de los títulos" hint="El número de fila en Excel. 0 si la tabla no tiene títulos.">
        <TextSetting value={String(table.headerRow)} inputMode="numeric" onSave={(v) => onChange({ headerRow: toInt(v), columns: undefined })} />
      </Field>
      {uses.nameOrder && (
        <Field label="Los nombres están escritos como">
          <Select value={s.nameOrder} onChange={(e) => onChange({ nameOrder: e.target.value as 'first' | 'last' })}>
            <option value="first">Nombre y apellido</option>
            <option value="last">Apellido y nombre</option>
          </Select>
        </Field>
      )}
      {uses.dateOrder && (
        <Field label="Las fechas están escritas como">
          <Select value={s.dateOrder} onChange={(e) => onChange({ dateOrder: e.target.value as 'dmy' | 'mdy' })}>
            <option value="dmy">Día/mes/año</option>
            <option value="mdy">Mes/día/año</option>
          </Select>
        </Field>
      )}
      {uses.period && (
        <>
          <Field label="Mes" hint="Para las filas que no lo dicen.">
            <Select value={s.month ?? ''} onChange={(e) => onChange({ month: toInt(e.target.value) })}>
              <option value="">Sin indicar</option>
              {MONTHS.map((m, i) => (
                <option key={m} value={i + 1}>
                  {m}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Año" hint="Para las filas que no lo dicen.">
            <TextSetting value={s.year ? String(s.year) : ''} inputMode="numeric" placeholder="2024" maxLength={4} onSave={(v) => onChange({ year: toInt(v) })} />
          </Field>
        </>
      )}
      {kind === 'finance' && (
        <>
          {uses.type && (
            <Field label="Los montos son" hint="Para las filas que no lo dicen.">
              <Select value={s.type ?? ''} onChange={(e) => onChange({ type: (e.target.value || undefined) as TableOptions['type'] })}>
                <option value="">Según cada fila</option>
                <option value="INCOME">Ingresos</option>
                <option value="EXPENSE">Egresos</option>
              </Select>
            </Field>
          )}
          {refs.accounts.length > 0 && (
            <Field label="Cuenta" hint="Para las filas que no dicen otra.">
              <Select value={s.accountId ?? ''} onChange={(e) => onChange({ accountId: e.target.value || undefined })}>
                <option value="">La que elija Kahal</option>
                {refs.accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} ({a.currency})
                  </option>
                ))}
              </Select>
            </Field>
          )}
        </>
      )}
      {kind === 'members' && (
        <>
          <Field label="Estado" hint="Para quienes no tienen uno en la planilla.">
            <Select value={s.status ?? ''} onChange={(e) => onChange({ status: e.target.value })}>
              <option value="">Ninguno</option>
              {s.status && !refs.statuses.some((x) => x.name === s.status) && <option value={s.status}>{s.status}</option>}
              {refs.statuses.map((x) => (
                <option key={x.id} value={x.name}>
                  {x.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Ministerio de todas estas personas">
            <TextSetting value={s.ministry ?? ''} placeholder="Ninguno" maxLength={80} onSave={(v) => onChange({ ministry: v })} />
          </Field>
          {refs.campuses.length > 0 && (
            <Field label="Sede" hint="Para quienes no tienen una en la planilla.">
              <Select value={s.campusId ?? ''} onChange={(e) => onChange({ campusId: e.target.value || undefined })}>
                <option value="">Sin sede</option>
                {refs.campuses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </Field>
          )}
        </>
      )}
    </div>
  );
}

function Rows({ table, onToggle }: { table: ImportTable; onToggle: (row: ImportRow, include: boolean) => void }) {
  const [all, setAll] = useState(false);
  if (!table.rows.length) return <p className="border-b border-border px-5 py-6 text-center text-sm text-muted">No hay filas para importar. Revisa qué es cada columna.</p>;
  const rows = all ? table.rows : table.rows.slice(0, FEW_ROWS);
  const total = Object.values(table.counts).reduce((a, b) => a + b, 0);
  const isMembers = table.kind === 'members';
  return (
    <div className="border-b border-border last:border-b-0">
      <div className={clsx('overflow-x-auto', all && 'max-h-[32rem] overflow-y-auto')}>
        <table className="w-full">
          <thead className="border-b border-border bg-surface-2/50">
            <tr>
              <th className={`${th} w-10`}>
                <span className="sr-only">Importar</span>
              </th>
              <th className={th}>Fila</th>
              {(isMembers ? ['Persona', 'Contacto', 'Estado y ministerios'] : ['Fecha', 'Categoría', 'Detalle']).map((h) => (
                <th key={h} className={th}>
                  {h}
                </th>
              ))}
              {!isMembers && <th className={`${th} text-right`}>Monto</th>}
              <th className={th}>Resultado</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.map((r) => (
              <RowView key={r.key} row={r} onToggle={onToggle} />
            ))}
          </tbody>
        </table>
      </div>
      {total > FEW_ROWS && (
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-sm text-muted">
          <span>
            {all && total > table.rows.length ? `Primeras ${number(table.rows.length)} de ${number(total)} filas, empezando por las que conviene revisar.` : `${number(rows.length)} de ${number(total)} filas`}
          </span>
          <Button variant="secondary" size="sm" onClick={() => setAll(!all)}>
            {all ? 'Ver menos' : 'Ver más'}
          </Button>
        </div>
      )}
    </div>
  );
}

function RowView({ row, onToggle }: { row: ImportRow; onToggle: (row: ImportRow, include: boolean) => void }) {
  const { member: m, transaction: t } = row;
  const included = row.action === 'create' || row.action === 'update';
  const status = ACTION[row.action];
  return (
    <tr className={clsx(!included && 'text-muted')}>
      <td className={td}>
        <input
          type="checkbox"
          className="size-4 accent-[var(--accent)]"
          checked={included}
          disabled={row.action === 'error'}
          onChange={(e) => onToggle(row, e.target.checked)}
          aria-label={`Importar la fila ${row.row}`}
        />
      </td>
      <td className={`${td} tabular text-muted`}>{row.row}</td>
      {m && (
        <>
          <td className={td}>
            <p className="font-medium whitespace-nowrap">{m.name}</p>
            <p className="text-xs text-muted">{[m.documentId, m.birthDate && dayLabel(m.birthDate, 'short'), m.family && `Familia: ${m.family}`].filter(Boolean).join(' · ')}</p>
          </td>
          <td className={td}>
            <p className="whitespace-nowrap">{m.phone ?? '—'}</p>
            <p className="text-xs text-muted">{m.email}</p>
          </td>
          <td className={td}>
            <p>{[...m.statuses, ...m.ministries].join(', ') || '—'}</p>
            <p className="text-xs text-muted">{[m.campus, m.baptized && 'Bautizado/a'].filter(Boolean).join(' · ')}</p>
            {m.notes && <p className="max-w-72 truncate text-xs text-muted" title={m.notes}>{`Notas: ${m.notes}`}</p>}
          </td>
        </>
      )}
      {t && (
        <>
          <td className={`${td} tabular whitespace-nowrap`}>{t.date ? dayLabel(t.date, 'short') : '—'}</td>
          <td className={td}>
            <p className="whitespace-nowrap">{t.category ?? '—'}</p>
            <p className="text-xs text-muted">{t.account}</p>
          </td>
          <td className={td}>
            <div className="max-w-64">
              <p className="truncate" title={t.description ?? undefined}>
                {t.description || '—'}
              </p>
              <p className="truncate text-xs text-muted">{[t.member, t.reference].filter(Boolean).join(' · ')}</p>
            </div>
          </td>
          <td className={`${td} tabular text-right font-medium whitespace-nowrap`}>
            <span className={clsx(included && t.type === 'INCOME' && 'text-success')}>
              {t.type === 'EXPENSE' ? '−' : t.type === 'INCOME' ? '+' : ''}
              {t.currency ? money(t.amount, t.currency) : number(t.amount)}
            </span>
          </td>
        </>
      )}
      <td className={td}>
        <Badge tone={status.tone}>{status.label}</Badge>
        {row.issues.map((i) => (
          <p key={i.text} className={clsx('mt-1 max-w-72 min-w-40 text-xs', i.level === 'error' ? 'text-danger' : 'text-warning')}>
            {i.text}
          </p>
        ))}
      </td>
    </tr>
  );
}
