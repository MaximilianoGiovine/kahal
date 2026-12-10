/**
 * Pruebas del intérprete de planillas. No necesitan base de datos: `npm run test:imports`.
 * Cada caso imita una planilla real de iglesia, con sus títulos, totales y datos desprolijos.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import * as ExcelJS from 'exceljs';
import { interpret, type TableOptions } from '../src/imports/interpret';
import { parseOptions } from '../src/imports/options';
import { type Cell, cleanName, readDate, readMoney, splitCouple, splitName } from '../src/imports/text';
import { parseCsv, readWorkbook, type SheetData } from '../src/imports/workbook';

const sheet = (name: string, rows: Cell[][], hidden = false): SheetData => ({
  name,
  hidden,
  rows: rows.map((cells, i) => ({ n: i + 1, cells })).filter((r) => r.cells.some((c) => c !== null)),
});
const run = (sheets: SheetData[], options?: Record<string, TableOptions>, file = 'planilla.xlsx') => interpret(sheets, file, options);
const day = (s: string) => new Date(s + 'T00:00:00Z');
const errors = (list: { issues: { level: string; text: string }[] }[]) => list.flatMap((x) => x.issues.filter((i) => i.level === 'error').map((i) => i.text));

describe('valores sueltos', () => {
  it('fechas', () => {
    const d = (v: Cell, h = {}) => readDate(v, h);
    assert.deepEqual(d('25/03/1980'), { date: '1980-03-25' });
    assert.deepEqual(d('5-3-80', { past: true }), { date: '1980-03-05' });
    assert.deepEqual(d('03/25/1980'), { date: '1980-03-25' });
    assert.deepEqual(d('12 de marzo de 1985'), { date: '1985-03-12' });
    assert.deepEqual(d('12-mar-85', { past: true }), { date: '1985-03-12' });
    assert.deepEqual(d('domingo 3 de marzo', { year: 2024 }), { date: '2024-03-03' });
    assert.deepEqual(d(29300, { past: true }), { date: '1980-03-20' });
    assert.deepEqual(d(5, { month: 2, year: 2024 }), { date: '2024-02-05' });
    assert.deepEqual(d('14/02', { past: true }), { partial: '14/02' });
    assert.deepEqual(d('1975', { past: true }), { partial: '1975' });
    assert.deepEqual(d('31/02/2020'), { error: true });
    assert.equal(d('-'), null);
  });

  it('montos', () => {
    const m = (v: Cell) => (readMoney(v) as { amount: number }).amount;
    assert.equal(m('$ 1.234,56'), 1234.56);
    assert.equal(m('1,234.56'), 1234.56);
    assert.equal(m('1.500'), 1500);
    assert.equal(m('1.500.000'), 1500000);
    assert.equal(m('1500,5'), 1500.5);
    assert.equal(m('(300)'), -300);
    assert.equal(m('$1.500.-'), 1500);
    assert.deepEqual(readMoney('U$S 100'), { amount: 100, currency: 'USD' });
    assert.deepEqual(readMoney('pagado'), { error: true });
    assert.equal(readMoney('$ -'), null);
  });

  it('nombres', () => {
    assert.deepEqual(splitName('PÉREZ, JUAN CARLOS', 'first'), { firstName: 'Juan Carlos', lastName: 'Pérez' });
    assert.deepEqual(splitName('Juan Carlos Pérez', 'first'), { firstName: 'Juan Carlos', lastName: 'Pérez' });
    assert.deepEqual(splitName('María de los Ángeles Gómez', 'first'), { firstName: 'María de los Ángeles', lastName: 'Gómez' });
    assert.deepEqual(splitName('Ana de la Cruz', 'first'), { firstName: 'Ana', lastName: 'de la Cruz' });
    assert.deepEqual(splitName('GÓMEZ LÓPEZ ANA', 'last'), { firstName: 'Ana', lastName: 'Gómez López' });
    assert.equal(cleanName('3) Hna. MARTA  DÍAZ'), 'Marta Díaz');
    assert.deepEqual(splitCouple('Juan y María Pérez'), ['Juan Pérez', 'María Pérez']);
    assert.equal(splitCouple('José Ortega y Gasset'), null);
  });
});

describe('personas', () => {
  it('listado con título, total y columnas desordenadas', () => {
    const r = run([
      sheet('Hoja1', [
        ['IGLESIA CRISTIANA - LISTADO DE MIEMBROS 2024'],
        [null],
        ['N°', 'Apellido y Nombre', 'D.N.I.', 'F. Nac.', 'Cel.', 'Correo electrónico', 'Domicilio', 'Localidad', 'Bautizado', 'Sexo', 'Estado civil'],
        [1, 'PEREZ JUAN CARLOS', 12345678, day('1980-05-03'), 1155443322, 'JUAN@MAIL.COM', 'San Martín 123', 'Rosario', 'SI', 'M', 'Casado'],
        [2, 'GOMEZ, MARIA', '23.456.789', '14/02', '11-2222-3333', 'sin mail', 'Belgrano 5', 'Rosario', 'x', 'F', 'Soltera'],
        [3, 'LOPEZ ANA', null, 'ayer', null, 'ana@', null, null, 'no', 'F', null],
        [null, 'TOTAL MIEMBROS', 3],
      ]),
    ]);
    assert.equal(r.tables.length, 1);
    assert.equal(r.tables[0].kind, 'members');
    assert.equal(r.tables[0].headerRow, 3);
    const [juan, maria, ana] = r.members;
    assert.equal(r.members.length, 3);
    assert.deepEqual([juan.firstName, juan.lastName], ['Juan Carlos', 'Perez']);
    assert.deepEqual(
      [juan.email, juan.documentId, juan.birthDate, juan.phone, juan.address, juan.baptized, juan.gender],
      ['juan@mail.com', '12345678', '1980-05-03', '1155443322', 'San Martín 123, Rosario', true, 'MALE'],
    );
    assert.ok(juan.notes.includes('Estado civil: Casado'));
    assert.deepEqual([maria.firstName, maria.lastName, maria.baptized, maria.email], ['Maria', 'Gomez', true, null]);
    assert.ok(maria.notes.includes('Nacimiento: 14/02'));
    assert.deepEqual([ana.firstName, ana.lastName, ana.baptized], ['Ana', 'Lopez', false]);
    assert.equal(ana.issues.length, 2);
    assert.ok(r.tables[0].skipped.some((s) => s.reason === 'Es un total'));
  });

  it('M es mujer si la otra letra es H o V', () => {
    const r = run([sheet('Miembros', [['Nombre', 'Apellido', 'Sexo'], ['Ana', 'Ruiz', 'M'], ['Luis', 'Ruiz', 'H']])]);
    assert.deepEqual(r.members.map((m) => m.gender), ['FEMALE', 'MALE']);
  });

  it('ministerios con X en columnas, familia escrita una sola vez y hojas por grupo', () => {
    const r = run([
      sheet('Miembros', [
        ['Familia', 'Nombre', 'Apellido', 'Parentesco', 'Alabanza', 'Escuela Dominical', 'Profesión'],
        ['Familia Pérez', 'Juan', 'Pérez', 'Padre', 'X', null, 'Albañil'],
        [null, 'Rosa', 'Pérez', 'Madre', null, 'x', null],
        [null, 'Luis', 'Gómez', null, null, null, null],
      ]),
      sheet('JÓVENES', [['Nombre y apellido', 'Celular'], ['Lucas Pérez', '341 555-1234']]),
      sheet('Inactivos', [['Nombre y apellido', 'Celular'], ['Pedro Sosa', '341 555-9999']]),
    ]);
    const [juan, rosa, luis, lucas, pedro] = r.members;
    assert.deepEqual(juan.ministries, ['Alabanza']);
    assert.deepEqual(rosa.ministries, ['Escuela Dominical']);
    assert.deepEqual([juan.family, rosa.family, luis.family], ['Familia Pérez', 'Familia Pérez', null]);
    assert.ok(juan.notes.includes('Profesión: Albañil'));
    assert.deepEqual(lucas.ministries, ['Jóvenes']);
    assert.deepEqual(pedro.statuses, ['Inactivo']);
  });

  it('sin encabezado, o con un título solo', () => {
    const a = run([sheet('Hoja1', [['Juan Pérez', 'juan@a.com'], ['María Gómez', 'maria@a.com'], ['Pedro Díaz', 'pedro@a.com']])]);
    assert.deepEqual(a.members.map((m) => [m.lastName, m.email]), [['Pérez', 'juan@a.com'], ['Gómez', 'maria@a.com'], ['Díaz', 'pedro@a.com']]);
    const b = run([sheet('Hoja1', [['Nombre'], ['Juan Pérez'], ['María Gómez']])]);
    assert.deepEqual(b.members.map((m) => m.lastName), ['Pérez', 'Gómez']);
  });

  it('corrige el día y el mes que Excel invirtió', () => {
    const rows: Cell[][] = [['Nombre', 'Apellido', 'Fecha de nacimiento']];
    for (let i = 1; i <= 6; i++) rows.push(['Ana', 'A' + i, day('1990-0' + i + '-05')]);
    rows.push(['Eva', 'B', '25/03/1990'], ['Eva', 'C', '17/08/1991']);
    const r = run([sheet('Miembros', rows)]);
    assert.equal(r.members[1].birthDate, '1990-05-02');
    assert.equal(r.members[6].birthDate, '1990-03-25');
    assert.equal(r.tables[0].warnings.length, 1);
  });

  it('una persona corrige la interpretación', () => {
    const s = [sheet('Hoja1', [['Nombre', 'Dato'], ['Pérez Juan', '1155667788']])];
    const r = run(s, { '0-0': { kind: 'members', nameOrder: 'last', columns: { 1: 'phone' } } });
    assert.deepEqual([r.members[0].firstName, r.members[0].lastName, r.members[0].phone], ['Juan', 'Pérez', '1155667788']);
  });
});

describe('finanzas', () => {
  it('libro diario con saldo, totales y fechas sin repetir', () => {
    const r = run([
      sheet('Caja', [
        ['TESORERÍA - MARZO 2024'],
        ['Fecha', 'Concepto', 'Ingresos', 'Egresos', 'Saldo'],
        [null, 'Saldo anterior', null, null, 10000],
        [day('2024-03-03'), 'Ofrenda culto domingo', 15000, null, 25000],
        [null, 'Diezmos', '$ 20.000,00', null, 45000],
        [day('2024-03-05'), 'Pago de luz', null, 8000, 37000],
        [null, 'TOTALES', 35000, 8000, 37000],
      ]),
    ]);
    const [t] = r.tables;
    assert.equal(t.kind, 'finance');
    assert.equal(t.opening, 10000);
    assert.deepEqual(r.transactions.map((x) => [x.date, x.type, x.amount, x.inferred]), [
      ['2024-03-03', 'INCOME', 15000, 'Ofrendas'],
      ['2024-03-03', 'INCOME', 20000, 'Diezmos'],
      ['2024-03-05', 'EXPENSE', 8000, 'Servicios'],
    ]);
    assert.deepEqual(t.checks.map((c) => c.ok), [true, true]);
    assert.deepEqual(errors(r.transactions), []);
  });

  it('una hoja por mes con solo el día', () => {
    const r = run(
      [
        sheet('Enero', [['Día', 'Detalle', 'Entrada', 'Salida'], [7, 'Ofrenda', 100, null], [14, 'Gas', null, 50]]),
        sheet('Febrero', [['Día', 'Detalle', 'Entrada', 'Salida'], [4, 'Ofrenda', 200, null]]),
      ],
      undefined,
      'Tesoreria 2023.xlsx',
    );
    assert.deepEqual(r.transactions.map((x) => x.date), ['2023-01-07', '2023-01-14', '2023-02-04']);
  });

  it('sin año pide el año, y al indicarlo se resuelve', () => {
    const s = [sheet('Enero', [['Día', 'Detalle', 'Entrada', 'Salida'], [7, 'Ofrenda', 100, null]])];
    assert.equal(errors(run(s).transactions).length, 1);
    assert.equal(run(s, { '0-0': { year: 2024 } }).transactions[0].date, '2024-01-07');
  });

  it('matriz de diezmos por persona y mes', () => {
    const r = run([
      sheet('Hoja1', [
        ['DIEZMOS 2024'],
        ['Nombre', 'Enero', 'Febrero', 'Marzo', 'Total'],
        ['Juan Pérez', 100, null, 300, 400],
        ['Ana Díaz', 50, 60, null, 110],
        ['Total', 150, 60, 300, 510],
      ]),
    ]);
    assert.deepEqual(r.transactions.map((x) => [x.person, x.date, x.type, x.amount, x.inferred]), [
      ['Juan Pérez', '2024-01-01', 'INCOME', 100, 'Diezmos'],
      ['Juan Pérez', '2024-03-01', 'INCOME', 300, 'Diezmos'],
      ['Ana Díaz', '2024-01-01', 'INCOME', 50, 'Diezmos'],
      ['Ana Díaz', '2024-02-01', 'INCOME', 60, 'Diezmos'],
    ]);
    assert.equal(r.tables[0].checks.length, 3);
    assert.ok(r.tables[0].checks.every((c) => c.ok));
  });

  it('una columna por categoría, bajo Ingresos y Egresos', () => {
    const r = run([
      sheet('2024', [
        ['Fecha', 'Ingresos', null, null, 'Egresos', null, 'Total'],
        [null, 'Diezmos', 'Ofrendas', 'Kiosco', 'Alquiler', 'Varios', null],
        [day('2024-01-07'), 100, 50, 20, 80, 10, 80],
      ]),
    ]);
    assert.deepEqual(r.transactions.map((x) => [x.category, x.type, x.amount]), [
      ['Diezmos', 'INCOME', 100],
      ['Ofrendas', 'INCOME', 50],
      ['Kiosco', 'INCOME', 20],
      ['Alquiler', 'EXPENSE', 80],
      ['Varios', 'EXPENSE', 10],
    ]);
  });

  it('ingresos y egresos lado a lado, y uno debajo del otro', () => {
    const a = run([
      sheet('Caja', [
        ['INGRESOS', null, null, null, 'EGRESOS'],
        ['Fecha', 'Concepto', 'Monto', null, 'Fecha', 'Concepto', 'Monto'],
        [day('2024-01-07'), 'Ofrenda', 100, null, day('2024-01-08'), 'Flores', 30],
        [day('2024-01-14'), 'Ofrenda', 120, null, null, null, null],
      ]),
    ]);
    assert.equal(a.tables.length, 2);
    assert.deepEqual(a.transactions.map((x) => [x.type, x.amount, x.date]), [
      ['INCOME', 100, '2024-01-07'],
      ['INCOME', 120, '2024-01-14'],
      ['EXPENSE', 30, '2024-01-08'],
    ]);
    const b = run([
      sheet('Caja', [
        ['INGRESOS'],
        ['Fecha', 'Concepto', 'Monto'],
        [day('2024-01-07'), 'Ofrenda', 100],
        ['EGRESOS'],
        ['Fecha', 'Concepto', 'Monto'],
        [day('2024-01-08'), 'Flores', 30],
      ]),
    ]);
    assert.deepEqual(b.transactions.map((x) => [x.type, x.amount]), [
      ['INCOME', 100],
      ['EXPENSE', 30],
    ]);
  });

  it('no adivina si es ingreso o egreso, ni un monto ilegible', () => {
    const rows: Cell[][] = [['Fecha', 'Descripción', 'Importe'], [day('2024-01-01'), 'Coso', 100], [day('2024-01-02'), 'Ofrenda', 'pagó'], [day('2024-01-03'), 'Ofrenda', 5]];
    const r = run([sheet('Hoja1', rows)]);
    assert.equal(errors(r.transactions).length, 2);
    assert.equal(run([sheet('Hoja1', rows)], { '0-0': { type: 'EXPENSE' } }).transactions[0].type, 'EXPENSE');
  });

  it('avisa si el total de la planilla no coincide', () => {
    const r = run([sheet('Caja', [['Fecha', 'Concepto', 'Ingresos', 'Egresos'], [day('2024-01-01'), 'Ofrenda', 100, null], ['Total', null, 150, null]])]);
    assert.deepEqual(r.tables[0].checks.map((c) => [c.expected, c.actual, c.ok]), [[150, 100, false]]);
  });

  it('la exportación de Kahal se puede volver a leer', () => {
    const r = run([
      sheet('Movimientos', [
        ['Fecha', 'Tipo', 'Categoría', 'Cuenta', 'Moneda', 'Ingreso', 'Egreso', 'Miembro', 'Descripción', 'Referencia', 'Registrado por'],
        [day('2024-01-07'), 'Ingreso', 'Diezmos', 'Caja general', 'ARS', 100, null, 'Pérez, Juan', null, 'R-1', 'Ana'],
      ]),
    ]);
    assert.equal(r.transactions.length, 1);
    const [t] = r.transactions;
    assert.deepEqual([t.type, t.category, t.account, t.currency, t.amount, t.person, t.reference], ['INCOME', 'Diezmos', 'Caja general', 'ARS', 100, 'Pérez, Juan', 'R-1']);
  });
});

describe('archivos', () => {
  it('lee un .xlsx con fórmulas, celdas combinadas y dólares', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Caja');
    ws.addRow(['Fecha', 'Concepto', 'Ingresos', 'Egresos']);
    ws.addRow([day('2024-01-07'), 'Ofrenda', 100, 40]);
    ws.addRow([null, 'Donación', { formula: '50+25', result: 75 }, null]);
    ws.mergeCells('A2:A3');
    ws.mergeCells('D2:D3');
    ws.getCell('C2').numFmt = '"U$S" #,##0.00';
    const r = run(await readWorkbook(Buffer.from(await wb.xlsx.writeBuffer()), 'caja.xlsx'));
    assert.deepEqual(r.transactions.map((x) => [x.date, x.type, x.amount, x.currency]), [
      ['2024-01-07', 'INCOME', 100, 'USD'],
      ['2024-01-07', 'EXPENSE', 40, null],
      ['2024-01-07', 'INCOME', 75, null],
    ]);
  });

  it('lee CSV con comillas', () => {
    const s = parseCsv('﻿Nombre;Apellido;Notas\n"Ana ""Any""";Ruiz;"uno; dos"\n', 'x');
    assert.deepEqual(s.rows[1].cells, ['Ana "Any"', 'Ruiz', 'uno; dos']);
  });

  it('rechaza lo que no es una planilla', async () => {
    await assert.rejects(readWorkbook(Buffer.from('%PDF-1.4 hola'), 'x.pdf'), /Sube una planilla/);
    await assert.rejects(readWorkbook(Buffer.from('PK\x03\x04 roto'), 'x.xlsx'), /No se pudo abrir/);
  });

  it('descarta opciones inválidas', () => {
    const o = parseOptions('{"tables":{"0-0":{"kind":"otro","year":"x","columns":{"1":5}}},"values":[],"exclude":"x"}');
    assert.deepEqual(o.exclude, []);
    assert.equal(o.tables['0-0'].kind, undefined);
    assert.deepEqual(o.tables['0-0'].columns, {});
    assert.throws(() => parseOptions('{'), /inválidas/);
  });
});
