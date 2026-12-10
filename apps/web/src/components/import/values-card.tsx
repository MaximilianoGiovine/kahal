'use client';

import { Card, CardHeader, Select } from '@/components/ui';
import { plural, type ImportAnalysis, type ImportValue } from '@/lib/imports';

const GROUPS: { kind: ImportValue['kind']; title: string; create: string }[] = [
  { kind: 'category', title: 'Categorías', create: 'Crear la categoría' },
  { kind: 'account', title: 'Cuentas', create: 'Crear la cuenta' },
  { kind: 'status', title: 'Estados', create: 'Crear el estado' },
  { kind: 'ministry', title: 'Ministerios', create: 'Crear el ministerio' },
];

/** A qué corresponde en Kahal cada nombre que usa la planilla. */
export function ValuesCard({ analysis, onChange }: { analysis: ImportAnalysis; onChange: (key: string, target: string) => void }) {
  const groups = GROUPS.map((g) => ({ ...g, values: analysis.values.filter((v) => v.kind === g.kind) })).filter((g) => g.values.length);
  if (!groups.length) return null;
  return (
    <Card>
      <CardHeader title="A qué corresponde cada nombre" description="Kahal los relacionó con lo que tu iglesia ya tiene. Cambia lo que no sea correcto." />
      <div className="space-y-6 p-5">
        {groups.map((g) => (
          <section key={g.kind}>
            <h3 className="mb-3 text-sm font-semibold">{g.title}</h3>
            <ul className="grid gap-x-8 gap-y-3 lg:grid-cols-2">
              {g.values.map((v) => (
                <li key={v.key} className="grid items-center gap-2 sm:grid-cols-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm" title={v.label}>
                      {v.label}
                    </p>
                    <p className="text-xs text-muted">
                      {v.type && `${v.type === 'INCOME' ? 'Ingreso' : 'Egreso'} · `}
                      {plural(v.count, 'fila', 'filas')}
                    </p>
                  </div>
                  <Select value={v.target} onChange={(e) => onChange(v.key, e.target.value)} aria-label={`${g.title}: ${v.label}`}>
                    <Targets value={v} analysis={analysis} create={g.create} />
                  </Select>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </Card>
  );
}

function Targets({ value: v, analysis: { refs, creatable }, create }: { value: ImportValue; analysis: ImportAnalysis; create: string }) {
  const existing =
    v.kind === 'status'
      ? refs.statuses
      : v.kind === 'ministry'
        ? refs.ministries
        : v.kind === 'category'
          ? refs.categories.filter((c) => c.type === v.type)
          : refs.accounts.filter((a) => !v.currency || a.currency === v.currency).map((a) => ({ id: a.id, name: `${a.name} (${a.currency})` }));
  const canCreate = { status: creatable.statuses, ministry: creatable.ministries, category: creatable.categories, account: creatable.accounts }[v.kind];
  return (
    <>
      {v.target === 'none' && <option value="none">Elige una opción</option>}
      {(canCreate || v.target === 'new') && <option value="new">{create}</option>}
      {existing.map((x) => (
        <option key={x.id} value={x.id}>
          {x.name}
        </option>
      ))}
      {(v.kind === 'status' || v.kind === 'ministry') && <option value="ignore">Solo en las notas</option>}
    </>
  );
}
