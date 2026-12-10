import { BadRequestException } from '@nestjs/common';
import { TableOptions } from './interpret';

/** Lo que la persona ajustó al revisar la planilla. Llega como JSON junto al archivo. */
export interface ImportOptions {
  tables: Record<string, TableOptions>;
  /** A qué corresponde cada categoría, cuenta, estado o ministerio: un id, `new` o `ignore`. */
  values: Record<string, string>;
  /** Filas que no se importan. */
  exclude: string[];
  /** Filas que se importan aunque parezcan repetidas. */
  force: string[];
  /** Personas que ya están en Kahal: dejarlas como están o completar lo que les falta. */
  duplicates: 'skip' | 'complete';
}

const str = (v: unknown, max = 120) => (typeof v === 'string' && v.length <= max ? v : undefined);
const int = (v: unknown, min: number, max: number) => (typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : undefined);
const pick = <T extends string>(v: unknown, allowed: readonly T[]) => (allowed.includes(v as T) ? (v as T) : undefined);
const record = (v: unknown): [string, unknown][] => (v && typeof v === 'object' && !Array.isArray(v) ? Object.entries(v).slice(0, 5000) : []);
const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.length < 60).slice(0, 20_000) : []);

/** Se queda solo con lo que reconoce: el JSON viene del navegador. */
export function parseOptions(json: string | undefined): ImportOptions {
  let raw: Record<string, unknown> = {};
  if (json) {
    try {
      raw = JSON.parse(json) as Record<string, unknown>;
    } catch {
      throw new BadRequestException('Opciones de importación inválidas');
    }
  }
  if (!raw || typeof raw !== 'object') raw = {};
  const tables: Record<string, TableOptions> = Object.create(null);
  for (const [id, value] of record(raw.tables)) {
    const t = (value ?? {}) as Record<string, unknown>;
    tables[id] = {
      kind: pick(t.kind, ['members', 'finance', 'ignore']),
      headerRow: int(t.headerRow, 0, 1_048_576),
      columns: Object.fromEntries(record(t.columns).filter((e): e is [string, string] => str(e[1], 30) !== undefined)),
      nameOrder: pick(t.nameOrder, ['first', 'last']),
      dateOrder: pick(t.dateOrder, ['dmy', 'mdy']),
      year: int(t.year, 1900, 2100),
      month: int(t.month, 1, 12),
      type: pick(t.type, ['INCOME', 'EXPENSE']),
      status: str(t.status, 40),
      ministry: str(t.ministry, 80),
      campusId: str(t.campusId),
      accountId: str(t.accountId),
    };
  }
  const values: Record<string, string> = Object.create(null);
  for (const [k, v] of record(raw.values)) {
    const target = str(v);
    if (target) values[k] = target;
  }
  return { tables, values, exclude: list(raw.exclude), force: list(raw.force), duplicates: raw.duplicates === 'complete' ? 'complete' : 'skip' };
}
