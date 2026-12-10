/**
 * Prueba de punta a punta de la importación de planillas contra una API levantada de verdad.
 *
 *   API_URL=http://localhost:4000/api DATABASE_URL=... JWT_SECRET=... npm run test:imports:e2e
 *
 * Crea y borra sus propias iglesias, pero usa solo una base de pruebas: nunca la de producción.
 */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { JwtService } from '@nestjs/jwt';
import { Permission, PrismaClient, UserStatus } from '@prisma/client';
import * as ExcelJS from 'exceljs';

const API = process.env.API_URL ?? 'http://localhost:4000/api';
const db = new PrismaClient();
const jwt = new JwtService({ secret: process.env.JWT_SECRET });
const tag = randomBytes(4).toString('hex');

type Sheets = Record<string, unknown[][]>;
async function xlsx(sheets: Sheets) {
  const wb = new ExcelJS.Workbook();
  for (const [name, rows] of Object.entries(sheets)) wb.addWorksheet(name).addRows(rows);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

function client(token: string) {
  const headers = { Authorization: 'Bearer ' + token };
  const send = async (method: string, path: string, body?: FormData) => {
    const res = await fetch(API + path, { method, headers, body });
    return { status: res.status, body: await res.json().catch(() => undefined) };
  };
  const form = (file: Buffer, options: unknown, fingerprint?: string) => {
    const fd = new FormData();
    fd.append('file', new Blob([new Uint8Array(file)]), 'Iglesia 2024.xlsx');
    fd.append('options', JSON.stringify(options));
    if (fingerprint) fd.append('fingerprint', fingerprint);
    return fd;
  };
  return {
    analyze: (file: Buffer, options: unknown = {}) => send('POST', '/imports/analyze', form(file, options)),
    commit: (file: Buffer, options: unknown, fingerprint?: string) => send('POST', '/imports', form(file, options, fingerprint)),
    async run(file: Buffer, options: unknown = {}) {
      const a = await this.analyze(file, options);
      assert.equal(a.status, 201, JSON.stringify(a.body));
      return this.commit(file, options, a.body.fingerprint);
    },
    history: () => send('GET', '/imports'),
    undo: (id: string) => send('DELETE', '/imports/' + id),
  };
}

const day = (s: string) => new Date(s + 'T00:00:00Z');

describe('importación de planillas', () => {
  let churchA: string, churchB: string, norte: string, sur: string;
  let admin: ReturnType<typeof client>, adminB: ReturnType<typeof client>, secretary: ReturnType<typeof client>, treasurer: ReturnType<typeof client>, norteStaff: ReturnType<typeof client>, nobody: ReturnType<typeof client>;
  let book: Buffer;

  async function user(churchId: string, name: string, permissions: Permission[] | 'admin', campuses?: string[]) {
    const role = await db.churchRole.create({ data: { churchId, name, isAdmin: permissions === 'admin', permissions: permissions === 'admin' ? [] : permissions } });
    const u = await db.user.create({
      data: {
        churchId, email: name + '-' + tag + '@planillas.test', firstName: name, lastName: 'Prueba', status: UserStatus.ACTIVE, roles: { create: { roleId: role.id } },
        ...(campuses && { campusRestricted: true, campuses: { create: campuses.map((campusId) => ({ campusId })) } }),
      },
    });
    return client(await jwt.signAsync({ sub: u.id }, { expiresIn: '1h' }));
  }

  before(async () => {
    const make = (s: string) => db.church.create({ data: { name: s, slug: 'imp-' + s + '-' + tag, billingExempt: true } });
    churchA = (await make('a')).id;
    churchB = (await make('b')).id;
    norte = (await db.campus.create({ data: { churchId: churchA, name: 'Norte' } })).id;
    sur = (await db.campus.create({ data: { churchId: churchA, name: 'Sur' } })).id;
    for (const churchId of [churchA, churchB]) {
      await db.financeAccount.create({ data: { churchId, name: 'Caja general', currency: 'ARS' } });
      await db.financeCategory.createMany({ data: [{ churchId, name: 'Diezmos', type: 'INCOME', isTithe: true }, { churchId, name: 'Ofrendas', type: 'INCOME' }, { churchId, name: 'Servicios', type: 'EXPENSE' }] });
      await db.memberStatus.createMany({ data: [{ churchId, name: 'Miembro' }, { churchId, name: 'Inactivo', position: 1 }] });
    }
    await db.member.create({ data: { churchId: churchA, firstName: 'Ana', lastName: 'Díaz', documentId: '30.111.222', email: 'ana@original.test' } });
    admin = await user(churchA, 'admin', 'admin');
    adminB = await user(churchB, 'adminb', 'admin');
    secretary = await user(churchA, 'secretaria', ['MEMBERS_VIEW', 'MEMBERS_EDIT']);
    treasurer = await user(churchA, 'tesoreria', ['FINANCE_VIEW', 'FINANCE_EDIT']);
    norteStaff = await user(churchA, 'norte', ['MEMBERS_VIEW', 'MEMBERS_EDIT', 'FINANCE_VIEW', 'FINANCE_EDIT'], [norte]);
    nobody = await user(churchA, 'nadie', ['CONTENT_MANAGE']);
    book = await xlsx({
      Miembros: [
        ['LISTADO 2024'],
        ['Apellido y nombre', 'DNI', 'Celular', 'Email', 'Estado', 'Ministerio', 'Familia'],
        ['Pérez, Juan', 20111222, '341 555 1111', 'juan@x.test', 'Activo', 'Alabanza, Ujieres', 'Pérez'],
        ['Pérez, Rosa', 20333444, '341 555 1111', null, 'Probando', 'Alabanza', 'Pérez'],
        ['Díaz, Ana', 30111222, '341 555 2222', 'otra@x.test', 'Miembro', null, null],
        ['Juan Pérez', null, null, null, null, 'Multimedia', null],
      ],
      Diezmos: [
        ['Fecha', 'Nombre', 'Concepto', 'Ingresos', 'Egresos'],
        [day('2024-01-07'), 'Juan Pérez', 'Diezmo', 100, null],
        [day('2024-01-07'), 'Juan Pérez', 'Diezmo', 100, null],
        [day('2024-01-08'), 'Ana Díaz', 'Diezmo', 50, null],
        [day('2024-01-08'), 'Alguien Nuevo', 'Ofrenda', 10, null],
        [day('2024-01-09'), null, 'Luz', null, 30],
        ['Total', null, null, 260, 30],
      ],
    });
  });

  after(async () => {
    const churchId = { in: [churchA, churchB] };
    await db.transaction.deleteMany({ where: { churchId } });
    await db.member.deleteMany({ where: { churchId } });
    await db.financeAccount.deleteMany({ where: { churchId } });
    await db.church.deleteMany({ where: { id: churchId } });
    await db.user.deleteMany({ where: { email: { endsWith: '-' + tag + '@planillas.test' } } });
    await db.$disconnect();
  });

  it('analiza sin guardar nada', async () => {
    const { body } = await admin.analyze(book);
    assert.deepEqual(body.tables.map((t: any) => t.kind), ['members', 'finance']);
    assert.equal(body.summary.members.create, 2);
    assert.equal(body.summary.members.duplicate, 1);
    assert.equal(body.summary.members.merged, 1);
    assert.equal(body.summary.transactions.create, 5);
    assert.deepEqual(body.summary.totals, { ARS: { income: 260, expense: 30 } });
    assert.ok(body.tables[1].checks.every((c: any) => c.ok));
    assert.equal(await db.member.count({ where: { churchId: churchA } }), 1);
    assert.equal(await db.transaction.count({ where: { churchId: churchA } }), 0);
  });

  it('exige haber revisado lo que se guarda', async () => {
    assert.equal((await admin.commit(book, {}, 'otra')).status, 409);
    assert.equal((await admin.commit(book, {})).status, 409);
    const a = await admin.analyze(book);
    assert.equal((await admin.commit(book, { duplicates: 'complete' }, a.body.fingerprint)).status, 409);
  });

  it('importa, no repite y se puede deshacer', async () => {
    const r = await admin.run(book, { duplicates: 'complete' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.deepEqual([r.body.members, r.body.updated, r.body.transactions], [2, 1, 5]);

    const juan = await db.member.findFirstOrThrow({ where: { churchId: churchA, firstName: 'Juan' }, include: { statuses: { include: { status: true } }, ministries: { include: { ministry: true } }, family: true, transactions: true } });
    assert.equal(juan.documentId, '20111222');
    assert.deepEqual(juan.statuses.map((s) => s.status.name), ['Miembro']);
    assert.deepEqual(juan.ministries.map((m) => m.ministry.name).sort(), ['Alabanza', 'Multimedia', 'Ujieres']);
    assert.equal(juan.family?.name, 'Pérez');
    assert.equal(juan.transactions.length, 2);

    const ana = await db.member.findFirstOrThrow({ where: { churchId: churchA, firstName: 'Ana' }, include: { transactions: true, statuses: true } });
    assert.equal(ana.email, 'ana@original.test', 'no pisa lo que ya estaba');
    assert.equal(ana.phone, '341 555 2222', 'completa lo que faltaba');
    assert.equal(ana.transactions.length, 1);
    assert.equal(ana.statuses.length, 1);

    const light = await db.transaction.findFirstOrThrow({ where: { churchId: churchA, type: 'EXPENSE' }, include: { category: true } });
    assert.equal(light.category.name, 'Servicios');
    assert.equal(light.date.toISOString().slice(0, 10), '2024-01-09');
    const stranger = await db.transaction.findFirstOrThrow({ where: { churchId: churchA, amount: 10 } });
    assert.match(stranger.description ?? '', /Alguien Nuevo/);

    const again = await admin.analyze(book);
    assert.ok(again.body.previousImport);
    assert.equal(again.body.summary.members.create, 0);
    assert.equal(again.body.summary.transactions.create, 0);
    assert.equal(again.body.summary.transactions.duplicate, 5);
    assert.equal((await admin.commit(book, {}, again.body.fingerprint)).status, 400);

    assert.equal((await adminB.undo(r.body.id)).status, 404, 'otra iglesia no puede deshacerla');
    assert.equal((await treasurer.undo(r.body.id)).status, 404, 'tesorería no toca las fichas');
    const undo = await admin.undo(r.body.id);
    assert.equal(undo.status, 200);
    assert.deepEqual(undo.body, { members: 2, transactions: 5, kept: 0 });
    assert.equal(await db.member.count({ where: { churchId: churchA } }), 1);
    assert.equal(await db.ministry.count({ where: { churchId: churchA } }), 0);
    assert.equal(await db.memberStatus.count({ where: { churchId: churchA } }), 2);
    assert.equal(await db.family.count({ where: { churchId: churchA } }), 0);
    assert.equal((await admin.undo(r.body.id)).status, 409);
  });

  it('dos envíos a la vez importan una sola vez', async () => {
    const a = await adminB.analyze(book);
    const results = await Promise.all([adminB.commit(book, {}, a.body.fingerprint), adminB.commit(book, {}, a.body.fingerprint)]);
    assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
    assert.equal(await db.transaction.count({ where: { churchId: churchB } }), 5);
    assert.equal(await db.member.count({ where: { churchId: churchB } }), 3);
  });

  it('al deshacer conserva las fichas que ya se usan', async () => {
    const { body } = await adminB.history();
    const ana = await db.member.findFirstOrThrow({ where: { churchId: churchB, firstName: 'Ana' } });
    const account = await db.financeAccount.findFirstOrThrow({ where: { churchId: churchB } });
    const category = await db.financeCategory.findFirstOrThrow({ where: { churchId: churchB, name: 'Diezmos' } });
    await db.transaction.create({ data: { churchId: churchB, accountId: account.id, categoryId: category.id, memberId: ana.id, type: 'INCOME', amount: 1, date: day('2024-02-01') } });
    const undo = await adminB.undo(body[0].id);
    assert.deepEqual(undo.body, { members: 2, transactions: 5, kept: 1 });
  });

  it('cada quien importa solo lo que puede registrar', async () => {
    const s = await secretary.analyze(book);
    assert.deepEqual(s.body.tables.map((t: any) => t.kind), ['members', 'ignore']);
    assert.equal(s.body.summary.transactions.create, 0);
    const forced = await secretary.analyze(book, { tables: { '1-0': { kind: 'finance' } } });
    assert.equal(forced.body.tables[1].kind, 'ignore');
    // Sin permiso para crear estados, lo desconocido queda en las notas.
    const rosa = s.body.tables[0].rows.find((r: any) => /Rosa/.test(r.member.name));
    assert.deepEqual(rosa.member.statuses, []);
    assert.match(rosa.member.notes, /Probando/);

    const t = await treasurer.analyze(book);
    assert.deepEqual(t.body.tables.map((x: any) => x.kind), ['ignore', 'finance']);
    assert.equal((await nobody.analyze(book)).status, 403);
    assert.equal((await nobody.history()).status, 403);
  });

  it('un id de otra iglesia no sirve', async () => {
    const foreign = await db.financeAccount.findFirstOrThrow({ where: { churchId: churchB } });
    const own = await db.financeAccount.findFirstOrThrow({ where: { churchId: churchA } });
    const { body } = await admin.analyze(book, { tables: { '1-0': { accountId: foreign.id } }, values: { 'category:INCOME:diezm': foreign.id } });
    assert.ok(body.tables[1].rows.every((r: any) => r.transaction.account === own.name));
  });

  it('las sedes limitan lo que se ve y dónde se guarda', async () => {
    await db.church.update({ where: { id: churchA }, data: { campusesEnabled: true } });
    await db.member.create({ data: { churchId: churchA, campusId: sur, firstName: 'Juan', lastName: 'Pérez', documentId: '20111222' } });
    const people = await xlsx({ Gente: [['Nombre', 'Apellido', 'DNI', 'Sede', 'Ministerio'], ['Juan', 'Pérez', 20111222, null, 'Coro'], ['Eva', 'Sosa', 1234567, 'Sur', null]] });
    const a = await norteStaff.analyze(people);
    // La ficha de la otra sede no se revela, y la sede ajena no se asigna.
    assert.equal(a.body.summary.members.create, 2);
    const r = await norteStaff.commit(people, {}, a.body.fingerprint);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const rows = await db.member.findMany({ where: { importId: r.body.id } });
    assert.deepEqual(rows.map((m) => m.campusId), [norte, norte]);
    assert.equal(await db.ministry.count({ where: { churchId: churchA, name: 'Coro' } }), 0);
    // Tampoco puede registrar en cuentas generales: crea la suya.
    const money = await xlsx({ Caja: [['Fecha', 'Concepto', 'Ingresos', 'Egresos'], [day('2024-01-07'), 'Ofrenda', 100, null], [day('2024-01-07'), 'Luz', null, 5]] });
    const m = await norteStaff.run(money);
    assert.equal(m.status, 201, JSON.stringify(m.body));
    const tx = await db.transaction.findFirstOrThrow({ where: { importId: m.body.id }, include: { account: true } });
    assert.equal(tx.account.campusId, norte);
    assert.equal((await norteStaff.undo(m.body.id)).status, 200);
  });

  it('una planilla grande se importa en un tiempo razonable', async () => {
    const rows: unknown[][] = [['Fecha', 'Nombre', 'Concepto', 'Ingresos', 'Egresos']];
    for (let i = 0; i < 12_000; i++) rows.push([day('2023-01-01'), 'Persona Número ' + (i % 900), 'Ofrenda ' + i, i + 1, null]);
    const people: unknown[][] = [['Nombre', 'Apellido', 'Celular']];
    for (let i = 0; i < 3000; i++) people.push(['Persona', 'Apellido' + i, '34155' + (10000 + i)]);
    const start = Date.now();
    const r = await adminB.run(await xlsx({ Caja: rows, Miembros: people }));
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.deepEqual([r.body.members, r.body.transactions], [3000, 12_000]);
    assert.ok(Date.now() - start < 60_000, (Date.now() - start) + ' ms');
    console.log('15.000 filas:', Date.now() - start, 'ms');
  });
});
