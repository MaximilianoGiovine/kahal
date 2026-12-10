import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Permission, Prisma } from '@prisma/client';
import { createHash } from 'crypto';
import { AuthUser, can } from '../common/auth-user';
import { campusFilter } from '../common/campus-scope';
import { parseDay } from '../common/time';
import { PrismaService } from '../prisma/prisma.service';
import { FINANCE_FIELDS, MEMBER_FIELDS } from './dictionary';
import { interpret, Interpretation } from './interpret';
import { ImportOptions } from './options';
import { Action, buildPlan, creatable, notesText, Plan, PlannedMember, PlannedTx } from './plan';
import { readWorkbook } from './workbook';

/** Filas de vista previa por tabla: primero las que hay que revisar. */
const PREVIEW_ROWS = 200;
const CHUNK = 1000;
const TX_TIMEOUT_MS = 180_000;

interface CreatedIds {
  statuses: string[];
  ministries: string[];
  families: string[];
  categories: string[];
  accounts: string[];
}

@Injectable()
export class ImportsService {
  constructor(private readonly prisma: PrismaService) {}

  async history(churchId: string, user: AuthUser) {
    const rows = await this.prisma.dataImport.findMany({
      where: { churchId, ...(!wholeChurch(user) && { userId: user.id }) },
      select: { id: true, fileName: true, members: true, updated: true, transactions: true, createdAt: true, undoneAt: true, userId: true, user: { select: { firstName: true, lastName: true } } },
      orderBy: { createdAt: 'desc' },
      take: 20,
    });
    // Quien solo maneja miembros no ve lo importado a finanzas, y al revés.
    return rows.filter((r) => allowed(user, r)).map(({ userId, ...r }) => ({ ...r, canUndo: !r.undoneAt && mayUndo(user, { ...r, userId }) }));
  }

  async analyze(churchId: string, user: AuthUser, file: Express.Multer.File, options: ImportOptions) {
    const data = await this.read(user, file, options);
    const [plan, previous] = await Promise.all([
      buildPlan(this.prisma, churchId, user, data, options),
      this.prisma.dataImport.findFirst({ where: { churchId, fileHash: hash(file), undoneAt: null }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } }),
    ]);
    return {
      tables: data.tables.map((t) => ({ ...t, counts: countBy(plan, t.id), rows: preview(plan, t.id) })),
      summary: summary(plan),
      values: plan.values,
      fields: { members: fieldList(MEMBER_FIELDS), finance: fieldList(FINANCE_FIELDS) },
      refs: {
        statuses: plan.refs.statuses,
        ministries: plan.refs.ministries,
        categories: plan.refs.categories.map(({ id, name, type }) => ({ id, name, type })),
        accounts: plan.refs.accounts.filter((a) => a.active).map(({ id, name, currency }) => ({ id, name, currency })),
        campuses: plan.refs.campuses.filter((c) => !user.campusScopes.MEMBERS || user.campusScopes.MEMBERS.includes(c.id)),
      },
      creatable: creatable(user),
      permissions: { members: can(user, Permission.MEMBERS_EDIT), finance: can(user, Permission.FINANCE_EDIT) },
      previousImport: previous?.createdAt ?? null,
      fingerprint: plan.fingerprint,
    };
  }

  async commit(churchId: string, user: AuthUser, file: Express.Multer.File, options: ImportOptions, reviewed?: string) {
    const data = await this.read(user, file, options);
    try {
      return await this.prisma.$transaction(
        async (tx) => {
          // Una importación por vez en cada iglesia: un doble clic no importa dos veces.
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`import:${churchId}`}))`;
          const plan = await buildPlan(tx, churchId, user, data, options);
          if (plan.fingerprint !== reviewed) {
            throw new ConflictException('Los datos de la iglesia cambiaron desde que revisaste la planilla. Revisa de nuevo el resultado antes de importar.');
          }
          return this.save(tx, churchId, user, file, plan);
        },
        { timeout: TX_TIMEOUT_MS, maxWait: 15_000 },
      );
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && ['P2002', 'P2003', 'P2025'].includes(e.code)) {
        throw new ConflictException('Alguien cambió los datos mientras se importaba. No se importó nada: vuelve a intentarlo.');
      }
      throw e;
    }
  }

  private async save(tx: Prisma.TransactionClient, churchId: string, user: AuthUser, file: Express.Multer.File, plan: Plan) {
    const members = plan.members.filter((m) => m.action === 'create');
    const updates = plan.members.filter((m) => m.action === 'update');
    const transactions = plan.transactions.filter((t) => t.action === 'create');
    if (!members.length && !updates.length && !transactions.length) throw new BadRequestException('No hay nada para importar en esta planilla');

    // Solo se crea lo que alguna fila usa.
    const { creates } = plan;
    const people = [...members, ...updates];
    const usedStatuses = new Set(people.flatMap((m) => m.statusIds));
    const usedMinistries = new Set(people.flatMap((m) => m.ministryIds));
    const usedFamilies = new Set(people.map((m) => m.familyId));
    const usedCategories = new Set(transactions.map((t) => t.categoryId));
    const usedAccounts = new Set(transactions.map((t) => t.accountId));
    const statuses = creates.statuses.filter((r) => usedStatuses.has(r.id));
    const ministries = creates.ministries.filter((r) => usedMinistries.has(r.id));
    const families = creates.families.filter((r) => usedFamilies.has(r.id));
    const categories = creates.categories.filter((r) => usedCategories.has(r.id));
    const accounts = creates.accounts.filter((r) => usedAccounts.has(r.id));
    const ids = (list: { id: string }[]) => list.map((r) => r.id);
    const created: CreatedIds = { statuses: ids(statuses), ministries: ids(ministries), families: ids(families), categories: ids(categories), accounts: ids(accounts) };

    const record = await tx.dataImport.create({
      data: {
        churchId,
        userId: user.id,
        fileName: fileName(file).slice(0, 200),
        fileHash: hash(file),
        members: members.length,
        updated: updates.length,
        transactions: transactions.length,
        created: created as unknown as Prisma.InputJsonObject,
      },
    });

    if (statuses.length) {
      const last = await tx.memberStatus.aggregate({ where: { churchId }, _max: { position: true } });
      const from = (last._max.position ?? -1) + 1;
      await tx.memberStatus.createMany({ data: statuses.map((s, i) => ({ id: s.id, name: s.name, churchId, position: from + i })) });
    }
    if (ministries.length) await tx.ministry.createMany({ data: ministries.map(({ id, name }) => ({ id, name, churchId })) });
    if (families.length) await tx.family.createMany({ data: families.map(({ id, name }) => ({ id, name, churchId })) });
    if (categories.length) await tx.financeCategory.createMany({ data: categories.map(({ id, name, type }) => ({ id, name, type, churchId })) });
    if (accounts.length) await tx.financeAccount.createMany({ data: accounts.map(({ id, name, currency, campusId }) => ({ id, name, currency, campusId, churchId })) });

    for (const part of chunks(members)) await tx.member.createMany({ data: part.map((m) => memberData(churchId, record.id, m)) });
    for (const m of updates) if (Object.keys(m.patch).length) await tx.member.update({ where: { id: m.id }, data: m.patch });
    for (const part of chunks(people.flatMap((m) => m.statusIds.map((statusId) => ({ statusId, memberId: m.id }))))) {
      await tx.memberStatusAssignment.createMany({ data: part, skipDuplicates: true });
    }
    for (const part of chunks(people.flatMap((m) => m.ministryIds.map((ministryId) => ({ ministryId, memberId: m.id }))))) {
      await tx.ministryMember.createMany({ data: part, skipDuplicates: true });
    }
    for (const part of chunks(transactions)) {
      await tx.transaction.createMany({
        data: part.map((t) => ({
          churchId,
          importId: record.id,
          createdById: user.id,
          accountId: t.accountId,
          categoryId: t.categoryId,
          memberId: t.memberId,
          type: t.draft.type!,
          amount: t.draft.amount,
          date: parseDay(t.draft.date!),
          description: t.description,
          reference: t.draft.reference,
        })),
      });
    }
    return { id: record.id, members: members.length, updated: updates.length, transactions: transactions.length };
  }

  /** Elimina lo que creó una importación. Se conserva lo que después empezó a usarse: fichas con cuenta o con otros movimientos. */
  async undo(churchId: string, user: AuthUser, id: string) {
    return this.prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`import:${churchId}`}))`;
        const record = await tx.dataImport.findFirst({ where: { id, churchId } });
        if (!record || (!wholeChurch(user) && record.userId !== user.id) || !allowed(user, record)) throw new NotFoundException('Importación no encontrada');
        if (record.undoneAt) throw new ConflictException('Esta importación ya se deshizo');
        if (!mayUndo(user, record)) throw new ForbiddenException('Solo puede deshacerla quien la hizo o quien puede dar de baja miembros');

        const transactions = await tx.transaction.deleteMany({ where: { churchId, importId: id, account: { campusId: campusFilter(user.campusScopes.FINANCE) } } });
        const members = await tx.member.deleteMany({
          where: { churchId, importId: id, userId: null, campusId: campusFilter(user.campusScopes.MEMBERS), transactions: { none: {} }, ledMinistries: { none: {} } },
        });
        const created = record.created as unknown as CreatedIds;
        await tx.family.deleteMany({ where: { churchId, id: { in: created.families }, members: { none: {} } } });
        await tx.ministry.deleteMany({ where: { churchId, id: { in: created.ministries }, members: { none: {} }, leaderId: null } });
        await tx.memberStatus.deleteMany({ where: { churchId, id: { in: created.statuses }, members: { none: {} } } });
        await tx.financeCategory.deleteMany({ where: { churchId, id: { in: created.categories }, transactions: { none: {} } } });
        await tx.financeAccount.deleteMany({ where: { churchId, id: { in: created.accounts }, transactions: { none: {} }, initialBalance: 0 } });
        const kept = await tx.member.count({ where: { churchId, importId: id } });
        await tx.dataImport.update({ where: { id }, data: { undoneAt: new Date() } });
        return { members: members.count, transactions: transactions.count, kept };
      },
      { timeout: TX_TIMEOUT_MS, maxWait: 15_000 },
    );
  }

  /** Lee e interpreta, dejando fuera lo que esta persona no puede registrar. */
  private async read(user: AuthUser, file: Express.Multer.File, options: ImportOptions): Promise<Interpretation> {
    const name = fileName(file);
    const data = interpret(await readWorkbook(file.buffer, name), name, options.tables);
    if (!data.tables.length) throw new BadRequestException('La planilla está vacía');
    const may = { members: can(user, Permission.MEMBERS_EDIT), finance: can(user, Permission.FINANCE_EDIT), ignore: true };
    for (const t of data.tables) {
      if (may[t.kind]) continue;
      t.reason = t.kind === 'finance' ? 'Son movimientos de dinero y no tienes permiso para registrar finanzas.' : 'Son datos de personas y no tienes permiso para editar miembros.';
      t.kind = 'ignore';
      t.checks = [];
    }
    if (!may.members) data.members = [];
    if (!may.finance) data.transactions = [];
    return data;
  }
}

const hash = (file: Express.Multer.File) => createHash('sha256').update(file.buffer).digest('hex');

/** Multer entrega el nombre en Latin-1 aunque el navegador lo mande en UTF-8. */
function fileName(file: Express.Multer.File) {
  const utf8 = Buffer.from(file.originalname, 'latin1').toString('utf8');
  return utf8.includes('�') ? file.originalname : utf8;
}

const fieldList = (fields: Record<string, string>) => Object.entries(fields).map(([value, label]) => ({ value, label }));

const wholeChurch = (user: AuthUser) => user.campusScopes.MEMBERS === null && user.campusScopes.FINANCE === null;

type Counted = { members: number; updated: number; transactions: number };

const allowed = (user: AuthUser, r: Counted) =>
  (!(r.members || r.updated) || can(user, Permission.MEMBERS_EDIT)) && (!r.transactions || can(user, Permission.FINANCE_EDIT));

/** Deshacer elimina fichas: lo puede hacer quien las importó o quien puede dar de baja miembros. */
const mayUndo = (user: AuthUser, r: Counted & { userId: string | null }) =>
  allowed(user, r) && (r.userId === user.id || !r.members || can(user, Permission.MEMBERS_DELETE));

function* chunks<T>(list: T[]) {
  for (let i = 0; i < list.length; i += CHUNK) yield list.slice(i, i + CHUNK);
}

function memberData(churchId: string, importId: string, { draft: d, ...m }: PlannedMember): Prisma.MemberCreateManyInput {
  const day = (v: string | null) => (v ? parseDay(v) : null);
  return {
    id: m.id,
    churchId,
    importId,
    firstName: d.firstName,
    lastName: d.lastName,
    email: d.email,
    phone: d.phone,
    documentId: d.documentId,
    birthDate: day(d.birthDate),
    gender: d.gender,
    address: d.address,
    joinedAt: day(d.joinedAt),
    baptismDate: day(d.baptismDate),
    baptized: d.baptized,
    familyId: m.familyId,
    familyRole: d.familyRole,
    notes: notesText(d.notes),
    campusId: m.campusId,
  };
}

type Counts = Record<Action, number>;
const noCounts = (): Counts => ({ create: 0, update: 0, duplicate: 0, merged: 0, error: 0, excluded: 0 });

function count(list: { action: Action }[]): Counts {
  const out = noCounts();
  for (const x of list) out[x.action]++;
  return out;
}

const inTable = (plan: Plan, id: string) => [...plan.members, ...plan.transactions].filter((x) => x.draft.table === id);
const countBy = (plan: Plan, id: string) => count(inTable(plan, id));

function summary(plan: Plan) {
  const currency = new Map([...plan.refs.accounts, ...plan.creates.accounts].map((a) => [a.id, a.currency as string]));
  const totals: Record<string, { income: number; expense: number }> = {};
  for (const t of plan.transactions) {
    if (t.action !== 'create') continue;
    const sum = (totals[currency.get(t.accountId)!] ??= { income: 0, expense: 0 });
    sum[t.draft.type === 'INCOME' ? 'income' : 'expense'] += t.draft.amount;
  }
  const people = plan.members.filter((m) => m.action === 'create' || m.action === 'update');
  const used = new Set(people.map((m) => m.familyId));
  return { members: count(plan.members), transactions: count(plan.transactions), totals, families: plan.creates.families.filter((f) => used.has(f.id)).length };
}

const ORDER: Record<Action, number> = { error: 0, duplicate: 2, merged: 2, excluded: 1, update: 3, create: 3 };

function preview(plan: Plan, id: string) {
  const names = new Map(
    [...plan.refs.statuses, ...plan.refs.ministries, ...plan.refs.families, ...plan.refs.categories, ...plan.refs.accounts, ...plan.refs.campuses, ...Object.values(plan.creates).flat()].map((r) => [r.id, r.name]),
  );
  const currency = new Map([...plan.refs.accounts, ...plan.creates.accounts].map((a) => [a.id, a.currency as string]));
  return inTable(plan, id)
    .map((x, i) => ({ x, i, order: x.issues.length && ORDER[x.action] > 1 ? 1.5 : ORDER[x.action] }))
    .sort((a, b) => a.order - b.order || a.i - b.i)
    .slice(0, PREVIEW_ROWS)
    .map(({ x }) => {
      const base = { key: x.draft.key, row: x.draft.row, action: x.action, issues: x.issues };
      if ('statusIds' in x) {
        const d = x.draft;
        return {
          ...base,
          member: {
            name: `${d.lastName}, ${d.firstName}`,
            phone: d.phone,
            email: d.email,
            documentId: d.documentId,
            birthDate: d.birthDate,
            family: x.familyId ? names.get(x.familyId) : null,
            campus: x.campusId ? names.get(x.campusId) : null,
            statuses: x.statusIds.map((s) => names.get(s)),
            ministries: x.ministryIds.map((m) => names.get(m)),
            baptized: d.baptized,
            notes: d.notes.join(' · ').slice(0, 300) || null,
          },
        };
      }
      const t = x as PlannedTx;
      return {
        ...base,
        transaction: {
          date: t.draft.date,
          type: t.draft.type,
          amount: t.draft.amount,
          currency: currency.get(t.accountId) ?? null,
          category: names.get(t.categoryId) ?? t.draft.category,
          account: names.get(t.accountId) ?? t.draft.account,
          member: t.memberName,
          description: t.description,
          reference: t.draft.reference,
        },
      };
    });
}
