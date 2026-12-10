import { BadRequestException } from '@nestjs/common';
import { execFile } from 'child_process';
import { randomUUID } from 'crypto';
import * as ExcelJS from 'exceljs';
import { promises as fs } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { Cell } from './text';

export interface SheetData {
  name: string;
  hidden: boolean;
  rows: { n: number; cells: Cell[] }[];
}

export const MAX_ROWS = 20_000;
const MAX_COLS = 120;
const MAX_SHEETS = 60;
/** Un .xlsx es un zip: chico por fuera puede ocupar gigas por dentro. */
const MAX_UNZIPPED = 120 * 1024 * 1024;
const CONVERT_TIMEOUT_MS = 60_000;

const OPEN_ERROR = 'No se pudo abrir la planilla. Puede estar dañada o protegida con contraseña: ábrela en Excel, guárdala como .xlsx y prueba de nuevo.';

/** Nodos que no aportan datos. Las validaciones sobre columnas enteras harían que ExcelJS cree millones de celdas. */
const IGNORED_NODES = ['dataValidations', 'conditionalFormatting', 'drawing', 'picture', 'extLst', 'tableParts', 'hyperlinks', 'pageSetup', 'headerFooter'];

/** Lee un archivo de Excel (.xlsx, .xls), LibreOffice (.ods) o CSV. */
export async function readWorkbook(buffer: Buffer, fileName: string): Promise<SheetData[]> {
  const ext = fileName.split('.').pop()?.toLowerCase() ?? '';
  const isZip = buffer.length > 4 && buffer.readUInt32LE(0) === 0x04034b50;
  const isOle = buffer.length > 8 && buffer.readUInt32BE(0) === 0xd0cf11e0;
  let sheets: SheetData[];
  if (isZip) {
    assertUnzippedSize(buffer);
    if (ext === 'ods' || ext === 'xlsb') sheets = await load(await convert(buffer, ext));
    else {
      try {
        sheets = await load(buffer);
      } catch {
        // Algunos archivos de otros programas no los lee ExcelJS y LibreOffice sí.
        sheets = await load(await convert(buffer, 'xlsx')).catch(() => {
          throw new BadRequestException(OPEN_ERROR);
        });
      }
    }
  } else if (isOle) {
    sheets = await load(await convert(buffer, 'xls'));
  } else if (['csv', 'tsv', 'txt'].includes(ext)) {
    sheets = [parseCsv(decode(buffer), fileName.replace(/\.[^.]+$/, ''))];
  } else {
    throw new BadRequestException('Sube una planilla de Excel (.xlsx o .xls), LibreOffice (.ods) o un archivo CSV.');
  }
  const total = sheets.reduce((n, s) => n + s.rows.length, 0);
  if (total > MAX_ROWS) throw new BadRequestException('La planilla tiene más de 20.000 filas. Divídela en varios archivos e impórtalos de a uno.');
  return sheets;
}

/** Suma el tamaño descomprimido que declara el índice del zip, sin descomprimir nada. */
function assertUnzippedSize(b: Buffer) {
  const stop = Math.max(0, b.length - 66_000);
  let end = b.length - 22;
  while (end >= stop && b.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < stop) throw new BadRequestException(OPEN_ERROR);
  let at = b.readUInt32LE(end + 16);
  let total = 0;
  for (let i = b.readUInt16LE(end + 10); i > 0 && at + 46 <= b.length && b.readUInt32LE(at) === 0x02014b50; i--) {
    total += b.readUInt32LE(at + 24);
    at += 46 + b.readUInt16LE(at + 28) + b.readUInt16LE(at + 30) + b.readUInt16LE(at + 32);
  }
  if (total > MAX_UNZIPPED) throw new BadRequestException('La planilla es demasiado grande. Quita las imágenes o divídela en varios archivos.');
}

async function load(buffer: Buffer): Promise<SheetData[]> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as unknown as Parameters<typeof wb.xlsx.load>[0], { ignoreNodes: IGNORED_NODES });
  return wb.worksheets.slice(0, MAX_SHEETS).map((ws) => {
    const rows: SheetData['rows'] = [];
    ws.eachRow((row, n) => {
      if (rows.length > MAX_ROWS) return;
      const cells: Cell[] = [];
      for (let c = 1; c <= Math.min(row.cellCount, MAX_COLS); c++) {
        const cell = row.getCell(c);
        const value = valueOf(cell);
        if (cell.isMerged && cell.master !== cell) {
          // Una celda combinada hacia abajo vale para todas sus filas (la familia, la fecha), pero un monto es uno solo.
          const down = Number(cell.master.col) === Number(cell.col);
          const money = typeof value === 'number' || (typeof value === 'string' && value.startsWith('USD '));
          cells.push(down && !money ? value : null);
        } else cells.push(value);
      }
      while (cells.length && cells[cells.length - 1] === null) cells.pop();
      if (cells.length) rows.push({ n, cells });
    });
    return { name: ws.name.trim(), hidden: ws.state !== 'visible', rows };
  });
}

function valueOf(cell: ExcelJS.Cell): Cell {
  let v: unknown = cell.value;
  if (v && typeof v === 'object' && !(v instanceof Date)) {
    const o = v as { result?: unknown; richText?: { text: string }[]; text?: unknown };
    if (o.richText) v = o.richText.map((t) => t.text).join('');
    else if ('text' in o) v = typeof o.text === 'object' ? (o.text as { richText?: { text: string }[] } | null)?.richText?.map((t) => t.text).join('') : o.text;
    else v = cell.result ?? o.result;
  }
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v;
  if (typeof v === 'string') return v.replace(/ /g, ' ').trim() || null;
  // El signo de dólar suele estar solo en el formato de la celda.
  if (typeof v === 'number') return /u\$s|us\$|usd/i.test(cell.numFmt ?? '') ? `USD ${v.toFixed(2)}` : v;
  return typeof v === 'boolean' ? v : null;
}

/** Convierte con LibreOffice, que la imagen de la API ya trae para Escenario. De a una: usa mucha memoria. */
let converting: Promise<unknown> = Promise.resolve();

function convert(buffer: Buffer, ext: string): Promise<Buffer> {
  const job = converting.then(() => runConvert(buffer, ext));
  converting = job.catch(() => undefined);
  return job;
}

async function runConvert(buffer: Buffer, ext: string): Promise<Buffer> {
  const dir = join(tmpdir(), `kahal-planilla-${randomUUID()}`);
  const out = join(dir, 'salida');
  await fs.mkdir(out, { recursive: true });
  try {
    const source = join(dir, `planilla.${ext}`);
    await fs.writeFile(source, buffer);
    const args = [`-env:UserInstallation=file://${join(dir, 'perfil')}`, '--headless', '--norestore', '--convert-to', 'xlsx', '--outdir', out, source];
    await new Promise<void>((resolve, reject) => {
      execFile(process.env.SOFFICE_PATH || 'soffice', args, { timeout: CONVERT_TIMEOUT_MS }, (e) => (e ? reject(e) : resolve()));
    });
    const result = await fs.readFile(join(out, 'planilla.xlsx'));
    assertUnzippedSize(result);
    return result;
  } catch (e) {
    if (e instanceof BadRequestException) throw e;
    const missing = (e as NodeJS.ErrnoException).code === 'ENOENT' && (e as NodeJS.ErrnoException).syscall?.startsWith('spawn');
    if (missing && ext !== 'xlsx') throw new BadRequestException('Este servidor no puede leer ese formato. Abre la planilla en Excel, guárdala como .xlsx y súbela de nuevo.');
    throw new BadRequestException(OPEN_ERROR);
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

function decode(b: Buffer): string {
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(b);
  } catch {
    return new TextDecoder('windows-1252').decode(b);
  }
}

export function parseCsv(text: string, name: string): SheetData {
  const head = text.slice(0, 5000);
  const sep = [';', '\t', ',', '|'].map((s) => ({ s, n: head.split(s).length })).sort((a, b) => b.n - a.n)[0].s;
  const rows: SheetData['rows'] = [];
  let cells: Cell[] = [];
  let field = '';
  let quoted = false;
  let n = 1;
  const endField = () => {
    cells.push(field.trim() || null);
    field = '';
  };
  const endRow = () => {
    endField();
    if (cells.some((c) => c !== null)) rows.push({ n, cells: cells.slice(0, MAX_COLS) });
    cells = [];
    n++;
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch !== '"') field += ch;
      else if (text[i + 1] === '"') {
        field += '"';
        i++;
      } else quoted = false;
    } else if (ch === '"' && !field.trim()) quoted = true;
    else if (ch === sep) endField();
    else if (ch === '\n') endRow();
    else if (ch !== '\r' && ch !== '﻿') field += ch;
  }
  if (field || cells.length) endRow();
  return { name, hidden: false, rows };
}
