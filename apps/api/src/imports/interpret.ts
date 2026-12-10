import {
  AMOUNT_FIELDS,
  FINANCE_FIELDS,
  FINANCE_WEIGHT,
  familyKey,
  Field,
  FinanceField,
  guessField,
  inferCategory,
  inferStatus,
  isMinistryName,
  Kind,
  MEMBER_FIELDS,
  MEMBER_WEIGHT,
  MemberField,
  readType,
  REPEATABLE,
  TxType,
  typeHint,
} from './dictionary';
import {
  Cell,
  cellText,
  cleanName,
  DateOrder,
  dateOrderOf,
  EMAIL,
  isFirstName,
  isMark,
  mentionsUsd,
  monthOf,
  NameOrder,
  nameOrderOf,
  norm,
  periodOf,
  phoneKey,
  readDate,
  readMoney,
  readYesNo,
  round2,
  splitCouple,
  splitList,
  splitName,
  swapDate,
  swappedDates,
  titleCase,
} from './text';
import { SheetData } from './workbook';

/** Lo que la persona corrigió de la interpretación de una tabla. */
export interface TableOptions {
  kind?: Kind;
  /** Fila del encabezado. 0: la tabla no tiene. */
  headerRow?: number;
  columns?: Record<string, string>;
  nameOrder?: NameOrder;
  dateOrder?: DateOrder;
  year?: number;
  month?: number;
  type?: TxType;
  status?: string;
  ministry?: string;
  campusId?: string;
  accountId?: string;
}

export interface Issue {
  level: 'error' | 'warning';
  text: string;
}

export interface MemberDraft {
  key: string;
  table: string;
  row: number;
  firstName: string;
  lastName: string;
  email: string | null;
  phone: string | null;
  documentId: string | null;
  birthDate: string | null;
  gender: 'MALE' | 'FEMALE' | null;
  address: string | null;
  joinedAt: string | null;
  baptismDate: string | null;
  baptized: boolean | null;
  family: string | null;
  familyRole: string | null;
  campus: string | null;
  statuses: string[];
  ministries: string[];
  notes: string[];
  issues: Issue[];
}

export interface TxDraft {
  key: string;
  table: string;
  row: number;
  date: string | null;
  type: TxType | null;
  amount: number;
  /** Categoría escrita en la planilla. */
  category: string | null;
  /** Categoría deducida de la descripción, cuando no hay una escrita. */
  inferred: string | null;
  account: string | null;
  currency: string | null;
  person: string | null;
  description: string | null;
  reference: string | null;
  issues: Issue[];
}

export interface Column {
  col: number;
  header: string;
  field: Field;
  /** El campo lo eligió la persona. */
  manual: boolean;
  samples: string[];
}

export interface Table {
  id: string;
  sheet: string;
  title: string | null;
  firstRow: number;
  lastRow: number;
  headerRow: number;
  kind: Kind;
  /** Por qué no se importa, si se descartó sola. */
  reason: string | null;
  columns: Column[];
  settings: { nameOrder: NameOrder; dateOrder: DateOrder; year: number | null; month: number | null; type: TxType | null; status: string | null; ministry: string | null; campusId: string | null; accountId: string | null };
  /** Qué ajustes tiene sentido mostrar. */
  uses: { nameOrder: boolean; dateOrder: boolean; period: boolean; type: boolean };
  warnings: string[];
  /** Totales de la planilla comparados con lo interpretado. */
  checks: { row: number; label: string; expected: number; actual: number; ok: boolean }[];
  skipped: { row: number; text: string; reason: string }[];
  /** "Saldo anterior" que trae la planilla. */
  opening: number | null;
}

export interface Interpretation {
  tables: Table[];
  members: MemberDraft[];
  transactions: TxDraft[];
}

type Row = SheetData['rows'][number];

interface Segment {
  id: string;
  sheet: SheetData;
  /** Filas de la hoja que abarca, con los títulos que están encima del encabezado. */
  rows: Row[];
  headerRow: number;
  from: number;
  to: number;
}

const TOTAL = /^(sub ?)?total(es)?\b|^gran total|^sumatoria|^suma( total)?$|^resultado|^balance/;
const BALANCE = /^saldos?\b|saldo (anterior|inicial|final|actual)|^transporte$|^arrastre|^viene de|^caja (anterior|inicial)/;
const IGNORED_SHEET = /\b(resumen|consolidado|presupuesto|grafico|graficos|instrucciones|inventario|asistencia|asistencias)\b/;

const filled = (row: Row, from = 0, to = Infinity) => row.cells.map((v, col) => ({ v, col })).filter((c) => c.v !== null && c.col >= from && c.col <= to);

/** Encabezado de una matriz por mes: "Enero", "ene-24" o una fecha. */
function headerPeriod(v: Cell | undefined): { month: number; year?: number } | null {
  if (v instanceof Date) return { month: v.getUTCMonth() + 1, year: v.getUTCFullYear() };
  if (typeof v !== 'string' || v.length > 16) return null;
  const words = norm(v).split(' ');
  if (words.length > 3 || !monthOf(words[0].replace(/\d+/g, ''))) return null;
  const p = periodOf(v);
  return p.month ? { month: p.month, year: p.year } : null;
}

const recognized = (v: Cell) => {
  if (headerPeriod(v)) return true;
  if (typeof v !== 'string') return false;
  return guessField(v, 'members') !== null || guessField(v, 'finance') !== null;
};

/** Qué tanto parece un encabezado: cuántas celdas reconoce, o 0 si no lo parece. */
function headerScore(row: Row): number {
  const cells = filled(row);
  if (cells.length < 2) return 0;
  const texts = cells.filter((c) => typeof c.v === 'string');
  const numbers = cells.filter((c) => typeof c.v === 'number' && !(c.v >= 1990 && c.v <= 2100));
  if (numbers.length || texts.some((c) => (c.v as string).length > 60 || EMAIL.test(c.v as string) || readMoneyText(c.v as string))) return 0;
  const hits = cells.filter((c) => recognized(c.v)).length;
  if (cells.length - texts.length > hits) return 0;
  // Muchas celdas iguales son datos ("Ingreso", "Ingreso"...), no títulos.
  if (hits < 2 || hits < cells.length * (hits >= 3 ? 0.3 : 0.5)) return 0;
  return hits;
}

const readMoneyText = (v: string) => /\d/.test(v) && /^[\s$()\-+.,\d]+$/.test(v) && !/^(19|20)\d{2}$/.test(v);

/** Segunda fila de un encabezado doble: completa lo que la primera deja en blanco. */
function isSubHeader(top: Row, next: Row | undefined): boolean {
  if (!next || next.n !== top.n + 1) return false;
  const cells = filled(next);
  if (cells.length < 2 || cells.some((c) => typeof c.v !== 'string' || readMoneyText(c.v))) return false;
  let under = 0;
  for (const { v, col } of cells) {
    const above = top.cells[col] ?? null;
    if (above === v) continue;
    const spanStart = above !== null && (top.cells[col + 1] ?? null) === null;
    if (above !== null && !spanStart) return false;
    under++;
  }
  return under >= 2 && cells.some((c) => recognized(c.v)) && cells.every((c) => (c.v as string).length <= 40);
}

/** Divide cada hoja en tablas: puede haber varias, una debajo de otra o lado a lado. */
function segment(sheets: SheetData[]): Segment[] {
  const out: Segment[] = [];
  sheets.forEach((sheet, s) => {
    if (!sheet.rows.length) return;
    const headers: { index: number; texts: string[] }[] = [];
    for (let i = 0; i < sheet.rows.length; i++) {
      const row = sheet.rows[i];
      const score = headerScore(row);
      if (!score) continue;
      const texts = filled(row).map((c) => norm(cellText(c.v)));
      const last = headers[headers.length - 1];
      if (last) {
        const same = texts.filter((t) => last.texts.includes(t)).length;
        if (same >= Math.max(2, Math.min(texts.length, last.texts.length) * 0.8)) {
          // El mismo encabezado repetido en otra página: la tabla sigue, salvo que un título la separe.
          const title = i > 0 ? filled(sheet.rows[i - 1]) : [];
          if (!(title.length === 1 && typeof title[0].v === 'string' && !TOTAL.test(norm(title[0].v)))) continue;
        } else {
          const prev = sheet.rows[i - 1];
          const gap = row.n - prev.n > 1 || filled(prev).length === 1;
          if (!gap || score < texts.length * 0.6) {
            if (!(i - 1 === last.index && isSubHeader(prev, row))) continue;
            last.index = i;
            last.texts = texts;
            continue;
          }
        }
      }
      if (isSubHeader(row, sheet.rows[i + 1])) i++;
      headers.push({ index: i, texts });
    }

    let k = 0;
    const push = (rows: Row[], headerRow: number, from: number, to: number) => out.push({ id: `${s}-${k++}`, sheet, rows, headerRow, from, to });
    if (!headers.length) {
      // Con un solo título conocido ("Nombre") no llega a parecer un encabezado.
      const alone = sheet.rows.slice(0, 10).find((r) => {
        const cells = filled(r);
        return cells.every((c) => typeof c.v === 'string' && !EMAIL.test(c.v)) && cells.some((c) => ['fullName', 'firstName', 'lastName'].includes(guessField(c.v as string, 'members') ?? ''));
      });
      push(sheet.rows, alone?.n ?? 0, 0, Infinity);
      return;
    }
    let start = 0;
    headers.forEach((h, i) => {
      let end = sheet.rows.length;
      const next = headers[i + 1];
      if (next) {
        // Los títulos sueltos de arriba del encabezado siguiente son de esa tabla.
        end = next.index;
        while (end - 1 > h.index && filled(sheet.rows[end - 1]).length === 1 && !TOTAL.test(norm(cellText(filled(sheet.rows[end - 1])[0].v)))) end--;
        const above = sheet.rows[end - 1];
        if (end - 1 > h.index && end === next.index && above.n === sheet.rows[next.index].n - 1 && isSubHeader(above, sheet.rows[next.index])) end--;
      }
      const rows = sheet.rows.slice(start, end);
      const header = sheet.rows[h.index];
      for (const [from, to] of splitSides(header)) push(rows, header.n, from, to);
      start = end;
    });
  });
  return out;
}

/** Tablas lado a lado: "Fecha, Concepto, Monto | Fecha, Concepto, Monto". */
function splitSides(header: Row): [number, number][] {
  const cells = filled(header);
  const first = norm(cellText(cells[0].v));
  const starts = [0];
  for (const { v, col } of cells.slice(2)) {
    const n = norm(cellText(v));
    if (n && (n === first || (/^(fecha|dia)$/.test(n) && cells.some((c) => c.col < col && norm(cellText(c.v)) === n)))) {
      if (filled(header, starts[starts.length - 1], col - 1).length >= 2 && filled(header, col).length >= 2 && !headerPeriod(v)) starts.push(col);
    }
  }
  return starts.map((from, i) => [from, i + 1 < starts.length ? starts[i + 1] - 1 : Infinity]);
}

// Interpretación de una tabla

interface Context {
  segment: Segment;
  fileName: string;
  options: TableOptions;
  single: boolean;
}

const columnName = (col: number): string => (col >= 26 ? columnName(Math.floor(col / 26) - 1) : '') + String.fromCharCode(65 + (col % 26));

export function interpret(sheets: SheetData[], fileName: string, options: Record<string, TableOptions> = {}): Interpretation {
  const segments = segment(sheets);
  const result: Interpretation = { tables: [], members: [], transactions: [] };
  for (const seg of segments) {
    interpretTable({ segment: seg, fileName: fileName.replace(/\.[^.]+$/, ''), options: options[seg.id] ?? {}, single: segments.length === 1 }, result);
  }
  return result;
}

function interpretTable(ctx: Context, out: Interpretation) {
  const { segment: seg, options } = ctx;
  const headerRow = options.headerRow ?? seg.headerRow;
  const headerIndex = headerRow ? seg.rows.findIndex((r) => r.n === headerRow) : -1;
  const header: Row = headerIndex >= 0 ? seg.rows[headerIndex] : { n: 0, cells: [] };
  const above = headerIndex > 0 ? seg.rows[headerIndex - 1] : null;
  const groups = above && filled(above).length >= 1 && above.n === header.n - 1 ? above : null;
  const body = seg.rows.slice(headerIndex + 1).filter((r) => filled(r, seg.from, seg.to).length > 0);

  // Textos sueltos encima del encabezado y el nombre de la hoja: dan el contexto (mes, año, ingresos o egresos).
  const titles = seg.rows
    .slice(0, Math.max(0, headerIndex))
    .filter((r) => !(r === groups && filled(r, seg.from, seg.to).length > 1))
    .flatMap((r) => filled(r, seg.from, seg.to).map((c) => cellText(c.v)))
    .filter((t) => t.length > 2 && t.length < 120);

  const width = Math.max(header.cells.length, ...body.map((r) => r.cells.length), 0);
  const columns: RawColumn[] = [];
  for (let col = seg.from; col < Math.min(width, seg.to + 1); col++) {
    const values = body.map((r) => r.cells[col] ?? null).filter((v) => v !== null);
    const label = header.cells[col] ?? (groups?.cells[col] && isSubHeader(groups, header) ? groups.cells[col] : null);
    if (!values.length && label === null) continue;
    columns.push({ col, cell: label, header: cellText(label), group: groupOf(groups, header, col), values });
  }

  const kindGuess = guessKind(columns, seg, ctx, titles);
  const kind = options.kind ?? kindGuess.kind;
  const guessKind_ = kind === 'ignore' ? kindGuess.best : kind;
  const mapped = mapColumns(columns, guessKind_, options.columns);
  const context = [...titles, seg.sheet.name, ctx.fileName];
  const period = contextPeriod(context, options);

  const table: Table = {
    id: seg.id,
    sheet: seg.sheet.name,
    title: titles[titles.length - 1] ?? null,
    firstRow: seg.rows[0].n,
    lastRow: seg.rows[seg.rows.length - 1].n,
    headerRow: header.n,
    kind,
    reason: kind === 'ignore' && !options.kind ? kindGuess.reason : null,
    columns: mapped.map((c) => ({ col: c.col, header: c.header || `Columna ${columnName(c.col)}`, field: c.field, manual: c.manual, samples: samples(c.values) })),
    settings: {
      nameOrder: options.nameOrder ?? 'first',
      dateOrder: options.dateOrder ?? dateOrderOf(mapped.filter((c) => DATE_FIELDS.has(c.field)).flatMap((c) => c.values)),
      year: period.year ?? null,
      month: period.month ?? null,
      type: options.type ?? null,
      status: options.status ?? null,
      ministry: options.ministry ?? null,
      campusId: options.campusId ?? null,
      accountId: options.accountId ?? null,
    },
    uses: { nameOrder: false, dateOrder: false, period: false, type: false },
    warnings: [],
    checks: [],
    skipped: [],
    opening: null,
  };
  out.tables.push(table);
  if (kind === 'ignore' || !body.length) return;
  const input: TableInput = { table, columns: mapped, body, header, titles, options, sheetName: seg.sheet.name, single: ctx.single };
  if (kind === 'members') out.members.push(...readMembers(input));
  else out.transactions.push(...readTransactions(input));
}

interface RawColumn {
  col: number;
  cell: Cell;
  header: string;
  group: string;
  values: Cell[];
}

interface MappedColumn extends RawColumn {
  field: Field;
  manual: boolean;
}

interface TableInput {
  table: Table;
  columns: MappedColumn[];
  body: Row[];
  header: Row;
  titles: string[];
  options: TableOptions;
  sheetName: string;
  single: boolean;
}

const DATE_FIELDS = new Set<Field>(['date', 'birthDate', 'joinedAt', 'baptismDate']);

function samples(values: Cell[]): string[] {
  const out: string[] = [];
  for (const v of values) {
    const t = cellText(v);
    if (t && !out.includes(t)) out.push(t.slice(0, 60));
    if (out.length === 3) break;
  }
  return out;
}

/** Título que abarca la columna desde la fila de arriba ("INGRESOS" sobre varias categorías). */
function groupOf(groups: Row | null, header: Row, col: number): string {
  if (!groups) return '';
  for (let c = col; c >= 0; c--) {
    const v = groups.cells[c];
    if (typeof v === 'string') return v === header.cells[c] && c !== col ? '' : v;
  }
  return '';
}

function contextPeriod(texts: string[], options: TableOptions): { month?: number; year?: number } {
  let month = options.month;
  let year = options.year;
  for (const t of texts) {
    const p = periodOf(t);
    month ??= p.month;
    year ??= p.year;
  }
  return { month, year };
}

const share = (values: Cell[], test: (v: Cell) => boolean) => (values.length ? values.filter(test).length / values.length : 0);
const isMoney = (v: Cell) => {
  const m = readMoney(v);
  return m === null || 'amount' in m;
};
const looksLikeName = (v: Cell) =>
  typeof v === 'string' &&
  !/\d|@/.test(v) &&
  cleanName(v)
    .split(/[\s,]+/)
    .some(isFirstName);

function guessKind(columns: RawColumn[], seg: Segment, ctx: Context, titles: string[]): { kind: Kind; best: 'members' | 'finance'; reason: string | null } {
  const score = (kind: 'members' | 'finance') => {
    const seen = new Set<Field>();
    let total = 0;
    for (const c of mapColumns(columns, kind)) {
      if (seen.has(c.field) && c.field !== 'periodAmount') continue;
      seen.add(c.field);
      total += (kind === 'members' ? MEMBER_WEIGHT[c.field as MemberField] : FINANCE_WEIGHT[c.field as FinanceField]) ?? 0;
    }
    if (kind === 'finance' && ![...seen].some((f) => AMOUNT_FIELDS.has(f))) total = Math.min(total, 2);
    if (kind === 'members' && !seen.has('fullName') && !seen.has('firstName') && !seen.has('lastName')) total = Math.min(total, 1);
    return total;
  };
  const members = score('members');
  const finance = score('finance');
  const best = finance > members ? 'finance' : 'members';
  if (seg.sheet.hidden) return { kind: 'ignore', best, reason: 'Es una hoja oculta de la planilla.' };
  if (IGNORED_SHEET.test(norm(seg.sheet.name)) && !ctx.single) return { kind: 'ignore', best, reason: 'Por el nombre, parece un resumen o datos que Kahal no usa. Si tiene datos para migrar, elige qué son.' };
  if (titles.some((t) => /\b(presupuesto|inventario|asistencia)\b/.test(norm(t))) && !ctx.single) return { kind: 'ignore', best, reason: 'Por el título, parece un resumen o datos que Kahal no usa. Si tiene datos para migrar, elige qué son.' };
  if (best === 'finance' ? finance >= 4 : members >= 2) return { kind: best, best, reason: null };
  return { kind: 'ignore', best, reason: 'No se reconocieron personas ni movimientos. Si los tiene, elige qué son e indica cada columna.' };
}

/** Asigna un dato a cada columna, por su título y por lo que contiene. */
function mapColumns(columns: RawColumn[], kind: 'members' | 'finance', overrides: Record<string, string> = {}): MappedColumn[] {
  const valid: Record<string, string> = kind === 'members' ? MEMBER_FIELDS : FINANCE_FIELDS;
  const out: MappedColumn[] = columns.map((c) => {
    const manual = overrides[c.col];
    if (manual && manual in valid) return { ...c, field: manual as Field, manual: true };
    return { ...c, field: (kind === 'members' ? memberField(c) : financeField(c)) ?? 'ignore', manual: false };
  });

  const has = (f: Field) => out.some((c) => c.field === f);
  const unknown = (c: MappedColumn) => !c.manual && guessField(c.header, kind) === null && !headerPeriod(c.cell);

  if (kind === 'members') {
    // Solo "Nombre", sin columna de apellido: es el nombre completo.
    if (has('firstName') && !has('lastName')) for (const c of out) if (c.field === 'firstName' && !c.manual) c.field = 'fullName';
    if (!has('fullName') && !has('lastName') && !has('firstName')) {
      const name = out.filter((c) => unknown(c) || !c.header).sort((a, b) => share(b.values, looksLikeName) - share(a.values, looksLikeName))[0];
      if (name && share(name.values, looksLikeName) >= 0.4) name.field = 'fullName';
    }
    if (has('fullName') && has('lastName') && has('firstName')) for (const c of out) if (c.field === 'fullName' && !c.manual) c.field = 'ignore';
    for (const c of out) {
      if (!unknown(c) || c.field !== 'ignore' || !c.values.length) continue;
      if (!has('email') && share(c.values, (v) => typeof v === 'string' && EMAIL.test(v)) >= 0.6) c.field = 'email';
      else if (!has('birthDate') && !c.header && share(c.values, (v) => v instanceof Date) >= 0.6) c.field = 'birthDate';
      else if (!has('phone') && !c.header && share(c.values, (v) => /^[+\d\s()-]{8,20}$/.test(cellText(v))) >= 0.6) c.field = 'phone';
      else if (!c.header && share(c.values, (v) => typeof v === 'number') >= 0.9) c.field = 'ignore';
      else c.field = 'notes';
    }
  } else {
    const amountKnown = out.some((c) => c.field === 'income' || c.field === 'expense' || c.field === 'amount' || c.field === 'periodAmount');
    for (const c of out) {
      if (!unknown(c) || !c.values.length) continue;
      const money = share(c.values, (v) => v !== null && isMoney(v) && !isMark(v));
      if (money >= 0.8) {
        // Sin una columna de monto, cada columna de números es una categoría. Bajo "Ingresos" o "Egresos", también.
        if (c.header && (!amountKnown || typeHint(c.group))) c.field = 'categoryAmount';
        else if (!c.header && !amountKnown && !has('amount')) c.field = 'amount';
      } else if (!c.header && !has('date') && share(c.values, (v) => v instanceof Date) >= 0.5) c.field = 'date';
      else if (!has('description')) c.field = 'description';
      else c.field = 'detail';
    }
    // Un total al lado de las categorías no se suma dos veces; si es la única columna de montos, es el monto.
    if (!out.some((c) => AMOUNT_FIELDS.has(c.field))) {
      const total = out.find((c) => !c.manual && /\btotal\b/.test(norm(c.header)) && share(c.values, isMoney) >= 0.6);
      if (total) total.field = 'amount';
    }
    if (out.some((c) => c.field === 'categoryAmount' || c.field === 'periodAmount')) {
      for (const c of out) if (!c.manual && /\btotal\b/.test(norm(c.header))) c.field = 'ignore';
    }
    // "Concepto" y "Detalle": el primero describe y el segundo completa.
  }

  const used = new Set<Field>();
  for (const c of [...out].sort((a, b) => Number(b.manual) - Number(a.manual) || a.col - b.col)) {
    if (used.has(c.field) && !REPEATABLE.has(c.field)) c.field = kind === 'members' ? 'notes' : 'detail';
    used.add(c.field);
  }
  return out;
}

function memberField(c: RawColumn): Field | null {
  if (headerPeriod(c.cell)) return 'ignore';
  const f = guessField(c.header, 'members');
  if (f === 'baptized' && share(c.values, (v) => v instanceof Date || (typeof v === 'string' && /\d{2,4}/.test(v))) >= 0.5) return 'baptismDate';
  if (f === 'baptismDate' && c.values.length && share(c.values, (v) => readYesNo(v) !== null) >= 0.6) return 'baptized';
  if (f === 'joinedAt' && c.values.length && share(c.values, (v) => typeof v === 'string' && readDate(v) !== null && 'error' in readDate(v)!) >= 0.8) return 'notes';
  if (f === 'status' && share(c.values, (v) => /^(solter|casad|viud|divorc|separad|concubin)/.test(norm(v))) >= 0.5) return 'notes';
  if (f === null || f === 'ministry') {
    // Columna con una X para cada integrante del ministerio.
    if (c.header && c.values.length && share(c.values, (v) => readYesNo(v) !== null) >= 0.9) {
      if (inferStatus(c.header)) return 'statusMark';
      if (isMinistryName(c.header)) return 'ministryMark';
      if (f === null) return 'notes';
    }
  }
  return f;
}

function financeField(c: RawColumn): Field | null {
  if (headerPeriod(c.cell)) return share(c.values, isMoney) >= 0.6 ? 'periodAmount' : 'ignore';
  const f = guessField(c.header, 'finance');
  if (!c.values.length) return f;
  const money = share(c.values, isMoney);
  // El título habla de dinero pero la columna tiene texto: "Ingreso" puede ser el tipo o el concepto.
  if ((f === 'income' || f === 'expense' || f === 'amount') && money < 0.5) return share(c.values, (v) => typeof v === 'string' && readType(v) !== null) >= 0.6 ? 'type' : 'description';
  if (f === 'categoryAmount' && money < 0.5) return 'description';
  if (f === 'type' && share(c.values, (v) => typeof v === 'string' && readType(v) !== null) < 0.5) return 'category';
  return f;
}

// Personas

const clip = (text: string, max: number) => (text.length > max ? text.slice(0, max).trim() : text);

function genderReader(values: Cell[]) {
  const set = new Set(values.map((v) => norm(cellText(v))));
  // "M" es mujer si el otro valor es H o V, y masculino si es F.
  const mIsFemale = ['h', 'v', 'hombre', 'varon'].some((x) => set.has(x)) && !set.has('f');
  return (v: Cell): 'MALE' | 'FEMALE' | null => {
    const n = norm(cellText(v));
    if (!n) return null;
    if (n === 'm') return mIsFemale ? 'FEMALE' : 'MALE';
    if (/^(masc|hombre|varon|male|h$|v$|nino$|caballero)/.test(n)) return 'MALE';
    if (/^(fem|mujer|female|f$|nina$|dama)/.test(n)) return 'FEMALE';
    return null;
  };
}

function readMembers(t: TableInput): MemberDraft[] {
  const { table, columns, body } = t;
  const by = (f: MemberField) => columns.filter((c) => c.field === f);
  const one = (f: MemberField) => by(f)[0];
  const full = one('fullName');
  const first = one('firstName');
  const last = one('lastName');
  const second = one('secondLastName');
  if (!full && !first && !last) {
    table.warnings.push('Falta indicar qué columna tiene el nombre de las personas.');
    return [];
  }
  table.uses.nameOrder = !!full;
  const order = t.options.nameOrder ?? (full ? nameOrderOf(full.values.map(cellText), full.header) : 'first');
  table.settings.nameOrder = order;
  table.uses.dateOrder = columns.some((c) => DATE_FIELDS.has(c.field) && c.values.some((v) => typeof v === 'string' && /\d[-/.]\d/.test(v)));

  if (t.options.status === undefined) table.settings.status = inferStatus(t.sheetName) ?? null;
  if (t.options.ministry === undefined && isMinistryName(t.sheetName)) table.settings.ministry = titleCase(t.sheetName);
  const gender = genderReader(one('gender')?.values ?? []);
  const dates = new Map(columns.filter((c) => DATE_FIELDS.has(c.field)).map((c) => [c.col, dateReader(t, c, c.field === 'birthDate')]));
  const families = familyNames(t, order);

  const out: MemberDraft[] = [];
  let section: { ministry?: string; status?: string } = {};
  let previous: { family: string; lastName: string } | null = null;
  const nameCols = new Set([full, first, last].filter((c) => !!c).map((c) => c.col));

  for (const row of body) {
    const cells = filled(row, columns[0].col, columns[columns.length - 1].col);
    if (!cells.length) continue;
    const text = cells.map((c) => cellText(c.v)).join(' · ');
    if (isRepeatedHeader(row, t.header)) continue;
    const firstText = norm(cellText(cells.find((c) => typeof c.v === 'string')?.v));
    if (TOTAL.test(firstText) || /^(cantidad|total) de\b/.test(firstText)) {
      table.skipped.push({ row: row.n, text, reason: 'Es un total' });
      continue;
    }
    if (cells.length === 1 && typeof cells[0].v === 'string' && (columns.length > 1 || isMinistryName(cells[0].v))) {
      const label = cells[0].v;
      const asName = nameCols.has(cells[0].col) && !(isMinistryName(label) || inferStatus(label) || norm(label).split(' ').length < 2);
      if (!asName) {
        section = isMinistryName(label) ? { ministry: titleCase(label) } : inferStatus(label) ? { status: titleCase(label) } : {};
        table.skipped.push({ row: row.n, text, reason: section.ministry ? 'Es un título: quienes siguen quedan en ese ministerio' : section.status ? 'Es un título: quienes siguen quedan con ese estado' : 'Parece un título' });
        continue;
      }
    }

    const get = (c?: MappedColumn) => (c ? cellText(row.cells[c.col]) : '');
    const issues: Issue[] = [];
    const notes: string[] = [];
    let people: { firstName: string; lastName: string }[];
    if (full && get(full)) {
      const couple = splitCouple(get(full));
      people = (couple ?? [get(full)]).map((n) => splitName(n, couple ? 'first' : order));
      if (couple) issues.push({ level: 'warning', text: `Eran dos personas en una fila ("${get(full)}"): se separaron` });
    } else people = [{ firstName: cleanName(get(first)), lastName: cleanName(get(last)) }];
    if (second && get(second)) people = people.map((p) => ({ ...p, lastName: `${p.lastName} ${cleanName(get(second))}`.trim() }));
    if (!people[0].firstName && !people[0].lastName) {
      table.skipped.push({ row: row.n, text, reason: 'No tiene nombre' });
      continue;
    }

    const readDay = (f: MemberField, label: string): string | null => {
      const c = one(f);
      const v = c ? (row.cells[c.col] ?? null) : null;
      if (!c || v === null) return null;
      const r = dates.get(c.col)!(v);
      if (!r) return null;
      if ('date' in r) {
        if (f === 'birthDate' && r.date > new Date().toISOString().slice(0, 10)) {
          notes.push(`${label}: ${cellText(v)}`);
          issues.push({ level: 'warning', text: `${label} en el futuro (${cellText(v)}): queda en las notas` });
          return null;
        }
        return r.date;
      }
      notes.push(`${label}: ${'partial' in r ? r.partial : cellText(v)}`);
      issues.push({ level: 'warning', text: 'partial' in r ? `${label} incompleta (${r.partial}): queda en las notas` : `${label} que no se entiende (${cellText(v)}): queda en las notas` });
      return null;
    };
    const birthDate = readDay('birthDate', 'Nacimiento');
    const joinedAt = readDay('joinedAt', 'Ingreso');
    const baptismCol = one('baptismDate');
    const baptismMark = baptismCol ? readYesNo(row.cells[baptismCol.col] ?? null) : null;
    const baptismDate = baptismMark === null ? readDay('baptismDate', 'Bautismo') : null;
    const baptizedCol = one('baptized');
    let baptized = baptizedCol ? readYesNo(row.cells[baptizedCol.col] ?? null) : baptismMark;
    if (baptizedCol && baptized === null && get(baptizedCol)) notes.push(`${baptizedCol.header || 'Bautizado'}: ${get(baptizedCol)}`);
    if (baptismDate) baptized = true;

    let email: string | null = null;
    const emailText = get(one('email'));
    if (emailText) {
      email = emailText.toLowerCase().replace(/^mailto:/, '').split(/[\s,;/<>]+/).find((x) => EMAIL.test(x)) ?? null;
      if (!email && /@|\w{4}/.test(emailText) && !['no tiene', 'sin email', 'sin mail', 'sin correo'].includes(norm(emailText))) {
        notes.push(`Email: ${emailText}`);
        issues.push({ level: 'warning', text: `Email que no es válido (${emailText}): queda en las notas` });
      }
    }

    const phones = by('phone').map(get).filter((p) => phoneKey(p) || /\d{5}/.test(p));
    const phone = [...new Set(phones)].join(' / ');
    if (phone.length > 40) notes.push(`Teléfonos: ${phone}`);

    const statuses = by('status').flatMap((c) => splitList(get(c)).filter((x) => /[a-z]/i.test(x)));
    for (const c of by('statusMark')) if (isMark(row.cells[c.col])) statuses.push(c.header);
    if (section.status) statuses.push(section.status);
    if (!statuses.length && table.settings.status) statuses.push(table.settings.status);
    if (baptized === null && statuses.some((s) => /^bautizad/.test(norm(s)))) baptized = true;

    const ministries = by('ministry').flatMap((c) => splitList(get(c)).filter((m) => !/^(no|ninguno|ninguna|si|x|-+)$/i.test(m)));
    for (const c of by('ministryMark')) if (isMark(row.cells[c.col])) ministries.push(c.header);
    if (section.ministry) ministries.push(section.ministry);
    if (table.settings.ministry) ministries.push(table.settings.ministry);

    for (const c of by('notes')) {
      const v = row.cells[c.col] ?? null;
      const value = isMark(v) ? 'Sí' : cellText(v);
      if (value && !/^[-–.]+$/.test(value)) notes.push(/^(observaciones|notas?|comentarios?)$/.test(norm(c.header)) || !c.header ? value : `${c.header}: ${value}`);
    }

    const genderCol = one('gender');
    const familyCol = one('family');
    let family: string | null = familyCol ? (families.get(norm(get(familyCol))) ?? null) : null;
    if (familyCol) {
      // Solo la primera persona de cada familia la trae escrita: sigue mientras el apellido sea el mismo.
      if (family) previous = { family, lastName: norm(people[0].lastName) };
      else if (previous && previous.lastName && norm(people[0].lastName) === previous.lastName) family = previous.family;
      else previous = null;
    }
    if (people.length > 1 && !family) family = people[1].lastName;

    people.forEach((p, i) => {
      const own = [...issues];
      let { firstName, lastName } = p;
      if (!lastName || !firstName) {
        const fallback = family ? titleCase(family.replace(/^(familia|flia\.?|fam\.?)\s+/i, '')) : '';
        own.push({ level: 'warning', text: !lastName ? (fallback ? `Sin apellido: se tomó el de la familia (${fallback})` : 'Falta el apellido') : 'Falta el nombre' });
        if (!lastName) lastName = fallback || '(sin apellido)';
        if (!firstName) firstName = '(sin nombre)';
      }
      out.push({
        key: `${table.id}:${row.n}${i ? `:${i}` : ''}`,
        table: table.id,
        row: row.n,
        firstName: clip(firstName, 60),
        lastName: clip(lastName, 60),
        email: i ? null : email,
        phone: phone ? clip(phone.length > 40 ? phones[0] : phone, 40) : null,
        documentId: i ? null : clip(get(one('documentId')), 30) || null,
        birthDate: i ? null : birthDate,
        gender: genderCol && !i ? gender(row.cells[genderCol.col] ?? null) : null,
        address: clip([...new Set(by('address').map(get).filter(Boolean))].join(', '), 200) || null,
        joinedAt,
        baptismDate: i ? null : baptismDate,
        baptized,
        family,
        familyRole: i ? null : clip(get(one('familyRole')), 40) || null,
        campus: get(one('campus')) || null,
        statuses: [...new Set(statuses)],
        ministries: [...new Set(ministries)],
        notes: i ? [] : notes,
        issues: own,
      });
    });
  }
  return out;
}

/** Nombre de cada familia. Si son números ("1", "2"), el apellido más común de sus integrantes. */
function familyNames(t: TableInput, order: NameOrder): Map<string, string> {
  const col = t.columns.find((c) => c.field === 'family');
  const out = new Map<string, string>();
  if (!col) return out;
  const last = t.columns.find((c) => c.field === 'lastName');
  const full = t.columns.find((c) => c.field === 'fullName');
  const names = new Map<string, string[]>();
  for (const row of t.body) {
    const raw = cellText(row.cells[col.col]);
    const key = norm(raw);
    if (!key || ['no', 'ninguna', 'x'].includes(key)) continue;
    if (!/^\d+$/.test(key)) {
      if (!out.has(key)) out.set(key, clip(titleCase(raw), 80));
      continue;
    }
    const lastName = last ? cleanName(cellText(row.cells[last.col])) : full ? splitName(cellText(row.cells[full.col]), order).lastName : '';
    names.set(key, [...(names.get(key) ?? []), lastName]);
  }
  for (const [key, list] of names) {
    const common = list.filter(Boolean).sort((a, b) => list.filter((x) => x === b).length - list.filter((x) => x === a).length)[0];
    out.set(key, common ? `${common} (${key})` : `Familia ${key}`);
  }
  // "Familia Pérez" y "Pérez" quedan con un solo nombre.
  const canonical = new Map<string, string>();
  for (const [key, name] of out) {
    const k = familyKey(name);
    if (!canonical.has(k)) canonical.set(k, name);
    out.set(key, canonical.get(k)!);
  }
  return out;
}

const isRepeatedHeader = (row: Row, header: Row) => {
  const cells = filled(row);
  return header.cells.length > 0 && cells.length >= 2 && cells.every((c) => norm(cellText(c.v)) === norm(cellText(header.cells[c.col])));
};

function dateReader(t: TableInput, column: MappedColumn, past: boolean) {
  const { table, options } = t;
  const swap = !options.dateOrder && swappedDates(column.values);
  if (swap) table.warnings.push(`En "${column.header}", Excel había invertido el día y el mes de varias fechas: se corrigieron. Compara algunas con la planilla.`);
  const order = options.dateOrder ?? dateOrderOf(column.values);
  return (v: Cell, month?: number, year?: number) => readDate(swap && v instanceof Date ? swapDate(v) : v, { order, past, month, year });
}

// Finanzas

function readTransactions(t: TableInput): TxDraft[] {
  const { table, columns, body, options } = t;
  const by = (f: FinanceField) => columns.filter((c) => c.field === f);
  const one = (f: FinanceField) => by(f)[0];
  const amounts = columns.filter((c) => AMOUNT_FIELDS.has(c.field));
  if (!amounts.length) {
    table.warnings.push('Falta indicar qué columna tiene los montos.');
    return [];
  }
  const context = [...t.titles].reverse().concat(t.sheetName);
  const tableType = options.type ?? context.map(typeHint).find((x) => x) ?? null;
  table.settings.type = tableType;
  table.uses.type = amounts.some((c) => c.field === 'amount' || c.field === 'categoryAmount' || c.field === 'periodAmount');
  const tableCategory = context.map((x) => inferCategory(x, tableType)).find((x) => x) ?? null;
  const dateCol = one('date');
  const readDay = dateCol ? dateReader(t, dateCol, false) : null;
  const categoryCol = one('category');
  const personCol = one('person');
  const isPeriod = amounts.some((c) => c.field === 'periodAmount');
  table.uses.dateOrder = !!dateCol && dateCol.values.some((v) => typeof v === 'string' && /\d[-/.]\d/.test(v));
  table.uses.period = isPeriod || (!dateCol && !by('month').length) || !!dateCol?.values.some((v) => typeof v === 'number' && v <= 31);
  if (by('income').some((c) => norm(c.header) === 'debe')) table.warnings.push('"Debe" se tomó como ingreso y "Haber" como egreso, como en un libro de caja. Si es al revés, cambia esas dos columnas.');

  const missing = columns.filter((c) => c.field === 'ignore' && !c.manual && c.header && !/total|saldo|acumulad|balance|^n$|^nro$/.test(norm(c.header)) && guessField(c.header, 'finance') === null && share(c.values, (v) => typeof v === 'number') >= 0.8);
  if (missing.length) table.warnings.push(`Estas columnas tienen números y no se importan: ${missing.map((c) => c.header).join(', ')}. Si son montos, elige qué son.`);

  // Una columna de egresos en negativo es lo habitual; un negativo aislado es una corrección.
  const mostlyNegative = new Map(amounts.map((c) => [c.col, share(c.values, (v) => {
    const m = readMoney(v);
    return !!m && 'amount' in m && m.amount < 0;
  }) > 0.5]));

  const out: TxDraft[] = [];
  let section: TxType | null = null;
  let sectionCategory: string | null = null;
  let month = table.settings.month ?? undefined;
  let year = table.settings.year ?? undefined;
  const yearFixed = options.year !== undefined;
  let lastDate: string | null = null;
  let carried = 0;
  // Sumas para comparar con las filas de total: desde el total anterior y desde el principio.
  const partial = new Map<number, number>();
  const overall = new Map<number, number>();

  // Si faltan años, se toma el de las fechas completas de la misma columna.
  if (year === undefined && dateCol && readDay) {
    const years = dateCol.values.map((v) => readDay(v)).flatMap((r) => (r && 'date' in r ? [Number(r.date.slice(0, 4))] : []));
    if (years.length) year = years[0];
  }

  for (const row of body) {
    const cells = filled(row, columns[0].col, columns[columns.length - 1].col);
    if (!cells.length || isRepeatedHeader(row, t.header)) continue;
    const text = cells.map((c) => cellText(c.v)).join(' · ');
    const labels = cells.filter((c) => typeof c.v === 'string' && !readMoneyText(c.v)).map((c) => norm(c.v as string));
    const money = (c: MappedColumn) => readMoney(row.cells[c.col] ?? null);

    if (cells.length === 1 && labels.length === 1 && !amounts.some((c) => c.col === cells[0].col)) {
      const label = cellText(cells[0].v);
      const p = periodOf(label);
      const hint = typeHint(label);
      if (p.month) {
        month = p.month;
        lastDate = null;
      }
      if (p.year && !yearFixed) year = p.year;
      if (!p.month && !TOTAL.test(norm(label))) {
        const category = inferCategory(label);
        section = hint ?? category?.type ?? section;
        if (category) sectionCategory = label;
        else if (hint) sectionCategory = null;
      }
      table.skipped.push({ row: row.n, text, reason: TOTAL.test(norm(label)) ? 'Es un total' : 'Es un título' });
      continue;
    }

    // "Total ofrenda del domingo", con su fecha, es un movimiento; sin fecha, es una suma.
    const dated = !!dateCol && row.cells[dateCol.col] instanceof Date;
    const isTotal = labels.slice(0, 3).some((l) => (dated ? /^(sub ?)?total(es)?( general| del mes| mes)?$/ : TOTAL).test(l));
    if (isTotal) {
      for (const c of amounts) {
        const m = money(c);
        if (!m || 'error' in m) continue;
        const since = round2(partial.get(c.col) ?? 0);
        const all = round2(overall.get(c.col) ?? 0);
        const expected = Math.abs(m.amount);
        const ok = [since, all, round2(since + (table.opening ?? 0)), round2(all + (table.opening ?? 0))].some((x) => Math.abs(x - expected) < 0.02);
        table.checks.push({ row: row.n, label: c.header || `Columna ${columnName(c.col)}`, expected, actual: Math.abs(all - expected) < Math.abs(since - expected) ? all : since, ok });
        partial.set(c.col, 0);
      }
      table.skipped.push({ row: row.n, text, reason: 'Es un total' });
      continue;
    }
    if (labels.some((l) => BALANCE.test(l))) {
      const n = [...cells].reverse().map((c) => readMoney(c.v)).find((m) => m && 'amount' in m);
      if (n && 'amount' in n && table.opening === null && !out.length) table.opening = n.amount;
      table.skipped.push({ row: row.n, text, reason: 'Es un saldo, no un movimiento' });
      continue;
    }

    const get = (c?: MappedColumn) => (c ? cellText(row.cells[c.col]) : '');
    const entries = amounts.map((c) => ({ c, m: money(c), raw: row.cells[c.col] ?? null })).filter(({ m, c, raw }) => m && !('amount' in m && m.amount === 0) && !(('error' in m) && c.field !== 'amount' && raw instanceof Date));
    if (!entries.length) {
      // Una fila de fecha sola encabeza los movimientos que siguen.
      const only = dateCol ? readDay!(row.cells[dateCol.col] ?? null, month, year) : null;
      if (only && 'date' in only) lastDate = only.date;
      table.skipped.push({ row: row.n, text, reason: 'No tiene monto' });
      continue;
    }

    // Fecha
    const rowMonth = one('month') ? (monthOf(get(one('month'))) ?? (Number(get(one('month'))) || undefined)) : undefined;
    const rowYear = one('year') ? Number(get(one('year'))) || undefined : undefined;
    const baseIssues: Issue[] = [];
    let date: string | null = null;
    if (!isPeriod) {
      const v = dateCol ? (row.cells[dateCol.col] ?? null) : null;
      const r = readDay && v !== null ? readDay(v, rowMonth ?? month, rowYear ?? year) : null;
      if (r && 'date' in r) date = r.date;
      else if (r) {
        table.uses.period = true;
        const day = Number(cellText(v));
        baseIssues.push({ level: 'error', text: 'partial' in r || (day >= 1 && day <= 31) ? `La fecha está incompleta (${cellText(v)}): indica el mes y el año de esta tabla` : `La fecha no se entiende (${cellText(v)})` });
      } else if (lastDate && !rowMonth) {
        date = lastDate;
        carried++;
      } else {
        table.uses.period = true;
        const m = rowMonth ?? month;
        const y = rowYear ?? year;
        if (m && y) date = `${y}-${String(m).padStart(2, '0')}-01`;
        else baseIssues.push({ level: 'error', text: 'Falta la fecha: indica el mes y el año de esta tabla' });
      }
      if (date) lastDate = date;
    }

    const typeText = get(one('type'));
    const rowType = typeText ? readType(typeText) : null;
    const categoryText = get(categoryCol) || null;
    const description = by('description').map(get).filter(Boolean).join(' · ');
    const details = by('detail').map((c) => (get(c) ? (/^(observaciones|notas?|comentarios?|detalle)$/.test(norm(c.header)) || !c.header ? get(c) : `${c.header}: ${get(c)}`) : '')).filter(Boolean);
    const person = personCol ? cleanName(get(personCol)) || null : null;
    const currencyText = get(one('currency'));

    for (const { c, m, raw } of entries) {
      const issues = [...baseIssues];
      let when = date;
      if (c.field === 'periodAmount') {
        const p = headerPeriod(c.cell)!;
        const y = rowYear ?? (yearFixed ? year : (p?.year ?? year));
        if (p && y) when = `${y}-${String(p.month).padStart(2, '0')}-01`;
        else issues.push({ level: 'error', text: 'Falta el año: indícalo en esta tabla' });
      } else if (isPeriod) issues.push({ level: 'error', text: 'Falta la fecha' });

      if (!m || 'error' in m) {
        // Texto suelto en una columna de montos ("pagado", "x"): no se puede adivinar.
        out.push({ key: `${table.id}:${row.n}:${c.col}`, table: table.id, row: row.n, date: when, type: null, amount: 0, category: null, inferred: null, account: null, currency: null, person, description: description || null, reference: null, issues: [...issues, { level: 'error', text: `El monto no se entiende (${cellText(raw)})` }] });
        continue;
      }

      const headerCategory = c.field === 'categoryAmount' ? c.header || null : null;
      const explicit = categoryText ?? headerCategory ?? sectionCategory;
      const label = explicit ?? description;
      let type: TxType | null = null;
      if (c.field === 'income') type = 'INCOME';
      else if (c.field === 'expense') type = 'EXPENSE';
      else {
        type = rowType ?? (options.type ?? null) ?? section ?? typeHint(c.group) ?? (c.field === 'amount' ? typeHint(c.header) : null);
        type ??= headerCategory ? (inferCategory(headerCategory)?.type ?? null) : null;
        type ??= tableType;
        if (!type && m.amount < 0) type = 'EXPENSE';
        type ??= inferCategory(label ?? '')?.type ?? inferCategory(description)?.type ?? tableCategory?.type ?? null;
        // Si la columna mezcla signos, los negativos son egresos y los positivos, ingresos.
        if (!type && c.values.some((v) => { const x = readMoney(v); return !!x && 'amount' in x && x.amount < 0; })) type = 'INCOME';
      }
      if (type && m.amount < 0 && !mostlyNegative.get(c.col) && !(type === 'EXPENSE' && c.field === 'amount')) {
        issues.push({ level: 'warning', text: `El monto es negativo: se tomó como ${type === 'INCOME' ? 'egreso' : 'ingreso'}` });
        type = type === 'INCOME' ? 'EXPENSE' : 'INCOME';
      }
      if (!type) {
        table.uses.type = true;
        issues.push({ level: 'error', text: 'No se sabe si es ingreso o egreso: indícalo en esta tabla' });
      }
      const amount = round2(Math.abs(m.amount));
      if (amount > 999_999_999_999) issues.push({ level: 'error', text: 'El monto es demasiado grande' });
      if (when && when > new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)) issues.push({ level: 'warning', text: 'La fecha está en el futuro' });

      const inferred = explicit ? null : ([description, details.join(' '), ...context].map((x) => inferCategory(x, type)?.name).find(Boolean) ?? null);
      const fullDescription = [description, ...details].filter(Boolean).join(' · ');
      const currency = m.currency ?? (currencyText ? (mentionsUsd(currencyText) ? 'USD' : norm(currencyText).toUpperCase().slice(0, 12)) : mentionsUsd(c.header) ? 'USD' : null);
      out.push({
        key: `${table.id}:${row.n}:${c.col}`,
        table: table.id,
        row: row.n,
        date: when,
        type,
        amount,
        category: explicit ? clip(explicit, 60) : null,
        inferred,
        account: get(one('account')) || null,
        currency,
        person,
        description: fullDescription ? clip(fullDescription, 500) : null,
        reference: clip(get(one('reference')), 100) || null,
        issues,
      });
      for (const sums of [partial, overall]) sums.set(c.col, (sums.get(c.col) ?? 0) + Math.abs(m.amount) * (m.amount < 0 && !mostlyNegative.get(c.col) ? -1 : 1));
    }
  }
  if (carried) table.warnings.push(`${carried === 1 ? '1 fila no tiene' : `${carried} filas no tienen`} fecha: se usó la de la fila anterior.`);
  if (isPeriod) table.warnings.push('Cada monto queda con fecha del primer día de su mes, porque la planilla no dice el día.');
  table.settings.year ??= year ?? null;
  return out;
}
