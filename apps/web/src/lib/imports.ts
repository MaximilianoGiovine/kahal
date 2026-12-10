import type { Currency, TxType } from './types';

export type ImportKind = 'members' | 'finance' | 'ignore';
/** create: se agrega · update: completa una ficha · duplicate: ya está · merged: repetida en la planilla · error: no se puede · excluded: la sacó la persona. */
export type ImportAction = 'create' | 'update' | 'duplicate' | 'merged' | 'error' | 'excluded';
export type ImportCounts = Record<ImportAction, number>;

/** Lo que se corrigió de la interpretación de una tabla. Lo que no está, lo decide Kahal. */
export interface TableOptions {
  kind?: ImportKind;
  headerRow?: number;
  columns?: Record<string, string>;
  nameOrder?: 'first' | 'last';
  dateOrder?: 'dmy' | 'mdy';
  year?: number;
  month?: number;
  type?: TxType;
  status?: string;
  ministry?: string;
  campusId?: string;
  accountId?: string;
}

export interface ImportOptions {
  tables: Record<string, TableOptions>;
  values: Record<string, string>;
  exclude: string[];
  force: string[];
  duplicates: 'skip' | 'complete';
}

export const NO_OPTIONS: ImportOptions = { tables: {}, values: {}, exclude: [], force: [], duplicates: 'skip' };

export interface ImportRow {
  key: string;
  row: number;
  action: ImportAction;
  issues: { level: 'error' | 'warning'; text: string }[];
  member?: {
    name: string;
    phone: string | null;
    email: string | null;
    documentId: string | null;
    birthDate: string | null;
    family: string | null;
    campus: string | null;
    statuses: string[];
    ministries: string[];
    baptized: boolean | null;
    notes: string | null;
  };
  transaction?: {
    date: string | null;
    type: TxType | null;
    amount: number;
    currency: Currency | null;
    category: string | null;
    account: string | null;
    member: string | null;
    description: string | null;
    reference: string | null;
  };
}

export interface ImportTable {
  id: string;
  sheet: string;
  title: string | null;
  firstRow: number;
  lastRow: number;
  headerRow: number;
  kind: ImportKind;
  reason: string | null;
  columns: { col: number; header: string; field: string; manual: boolean; samples: string[] }[];
  settings: { nameOrder: 'first' | 'last'; dateOrder: 'dmy' | 'mdy'; year: number | null; month: number | null; type: TxType | null; status: string | null; ministry: string | null; campusId: string | null; accountId: string | null };
  uses: { nameOrder: boolean; dateOrder: boolean; period: boolean; type: boolean };
  warnings: string[];
  checks: { row: number; label: string; expected: number; actual: number; ok: boolean }[];
  skipped: { row: number; text: string; reason: string }[];
  opening: number | null;
  counts: ImportCounts;
  rows: ImportRow[];
}

export interface ImportValue {
  key: string;
  kind: 'status' | 'ministry' | 'category' | 'account';
  label: string;
  type?: TxType;
  currency?: Currency;
  count: number;
  target: string;
}

type Ref = { id: string; name: string };

export interface ImportAnalysis {
  tables: ImportTable[];
  summary: { members: ImportCounts; transactions: ImportCounts; totals: Record<string, { income: number; expense: number }>; families: number };
  values: ImportValue[];
  fields: Record<'members' | 'finance', { value: string; label: string }[]>;
  refs: { statuses: Ref[]; ministries: Ref[]; categories: (Ref & { type: TxType })[]; accounts: (Ref & { currency: Currency })[]; campuses: Ref[] };
  creatable: { statuses: boolean; ministries: boolean; categories: boolean; accounts: boolean };
  permissions: { members: boolean; finance: boolean };
  previousImport: string | null;
  fingerprint: string;
}

export interface ImportRecord {
  id: string;
  fileName: string;
  members: number;
  updated: number;
  transactions: number;
  createdAt: string;
  undoneAt: string | null;
  canUndo: boolean;
  user: { firstName: string; lastName: string } | null;
}

export interface ImportResult {
  id: string;
  members: number;
  updated: number;
  transactions: number;
}

/** El archivo viaja en cada paso: Kahal no lo guarda. */
export function importForm(file: File, options: ImportOptions, fingerprint?: string) {
  const fd = new FormData();
  fd.append('file', file);
  fd.append('options', JSON.stringify(options));
  if (fingerprint) fd.append('fingerprint', fingerprint);
  return fd;
}

export const IMPORT_EXTENSIONS = ['xlsx', 'xlsm', 'xls', 'ods', 'csv'];
export const IMPORT_MAX_BYTES = 10 * 1024 * 1024;

export const plural = (n: number, one: string, many: string) => `${n.toLocaleString('es-419')} ${n === 1 ? one : many}`;

/** "12 personas nuevas, 3 fichas completadas y 40 movimientos". */
export function importSummary(r: { members: number; updated: number; transactions: number }) {
  const parts = [
    r.members && plural(r.members, 'persona nueva', 'personas nuevas'),
    r.updated && plural(r.updated, 'ficha completada', 'fichas completadas'),
    r.transactions && plural(r.transactions, 'movimiento', 'movimientos'),
  ].filter((p): p is string => !!p);
  return new Intl.ListFormat('es', { type: 'conjunction' }).format(parts);
}
