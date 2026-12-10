import { Currency, FinanceCategory, Permission, Prisma, PrismaClient } from '@prisma/client';
import { createHash, randomUUID } from 'crypto';
import { AuthUser, can } from '../common/auth-user';
import { campusFilter } from '../common/campus-scope';
import { parseDay } from '../common/time';
import { accountMatches, familyKey, inferCategory, inferStatus, nameMatchKey, OTHER_CATEGORY, TxType } from './dictionary';
import { Interpretation, Issue, MemberDraft, TxDraft } from './interpret';
import { ImportOptions } from './options';
import { docKey, isoDay, nameKey, nameTokens, norm, phoneKey, titleCase } from './text';

type Db = PrismaClient | Prisma.TransactionClient;

/** create: se agrega · update: completa una ficha · duplicate: ya está · merged: repetida en la planilla · error: no se puede · excluded: la sacó la persona. */
export type Action = 'create' | 'update' | 'duplicate' | 'merged' | 'error' | 'excluded';

export interface Ref {
  id: string;
  name: string;
  /** Todavía no existe: se crea al importar. */
  isNew: boolean;
}

export interface PlannedMember {
  draft: MemberDraft;
  action: Action;
  issues: Issue[];
  /** Id de la ficha: la que ya existe o la que se va a crear. */
  id: string;
  campusId: string | null;
  familyId: string | null;
  statusIds: string[];
  ministryIds: string[];
  /** Datos que se completan en una ficha que ya existe. */
  patch: Prisma.MemberUncheckedUpdateInput;
}

export interface PlannedTx {
  draft: TxDraft;
  action: Action;
  issues: Issue[];
  accountId: string;
  categoryId: string;
  memberId: string | null;
  memberName: string | null;
  description: string | null;
}

export interface ValueChoice {
  key: string;
  kind: 'status' | 'ministry' | 'category' | 'account';
  /** Como está escrito en la planilla. */
  label: string;
  type?: TxType;
  currency?: string;
  count: number;
  target: string;
}

export interface Plan {
  members: PlannedMember[];
  transactions: PlannedTx[];
  values: ValueChoice[];
  creates: {
    statuses: Ref[];
    ministries: Ref[];
    families: Ref[];
    categories: (Ref & { type: TxType })[];
    accounts: (Ref & { currency: Currency; campusId: string | null })[];
  };
  refs: Refs;
  /** Cambia si cambia cualquier cosa de lo que se va a guardar. */
  fingerprint: string;
}

export type Refs = Awaited<ReturnType<typeof loadRefs>>;

export async function loadRefs(db: Db, churchId: string, user: AuthUser) {
  const memberCampus = campusFilter(user.campusScopes.MEMBERS);
  const accountCampus = campusFilter(user.campusScopes.FINANCE);
  const [church, members, families, ministries, statuses, categories, accounts, campuses] = await Promise.all([
    db.church.findUniqueOrThrow({ where: { id: churchId }, select: { defaultCurrency: true, campusesEnabled: true } }),
    db.member.findMany({
      where: { churchId, campusId: memberCampus },
      select: {
        id: true, userId: true, firstName: true, lastName: true, email: true, phone: true, documentId: true, birthDate: true, gender: true, address: true,
        joinedAt: true, baptismDate: true, baptized: true, familyId: true, familyRole: true, notes: true, campusId: true, _count: { select: { statuses: true } }, ministries: { select: { ministryId: true } },
      },
    }),
    db.family.findMany({
      where: { churchId, ...(user.campusScopes.MEMBERS && { OR: [{ members: { some: { campusId: memberCampus } } }, { members: { none: {} } }] }) },
      select: { id: true, name: true },
      orderBy: { createdAt: 'asc' },
    }),
    db.ministry.findMany({ where: { churchId }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
    db.memberStatus.findMany({ where: { churchId }, select: { id: true, name: true }, orderBy: { position: 'asc' } }),
    db.financeCategory.findMany({ where: { churchId }, orderBy: [{ active: 'desc' }, { name: 'asc' }] }),
    db.financeAccount.findMany({ where: { churchId, campusId: accountCampus }, select: { id: true, name: true, currency: true, active: true, campusId: true }, orderBy: [{ active: 'desc' }, { createdAt: 'asc' }, { name: 'asc' }] }),
    db.campus.findMany({ where: { churchId, active: true }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
  ]);
  return { church, members, families, ministries, statuses, categories, accounts, campuses: church.campusesEnabled ? campuses : [] };
}

type ExistingMember = Refs['members'][number];

interface Candidate {
  id: string;
  name: string;
  tokens: string[];
  doc: string;
  email: string;
  phones: string[];
  birthDate: string | null;
  existing: ExistingMember | null;
  planned: PlannedMember | null;
}

/** Busca personas por documento, nombre, email, teléfono o nacimiento. */
class People {
  private readonly index = new Map<string, Candidate[]>();

  private keys(c: Candidate) {
    return [`n:${c.tokens.join(' ')}`, c.doc && `d:${c.doc}`, c.email && `e:${c.email}`, ...c.phones.map((p) => `p:${p}`), c.birthDate && `b:${c.birthDate}`].filter((k): k is string => !!k);
  }

  add(c: Candidate) {
    for (const key of this.keys(c)) {
      const list = this.index.get(key);
      if (!list) this.index.set(key, [c]);
      else if (!list.includes(c)) list.push(c);
    }
  }

  find(c: Candidate): { match: Candidate; differs: boolean } | { homonym: Candidate } | null {
    const get = (key: string) => this.index.get(key) ?? [];
    const byDoc = c.doc ? get(`d:${c.doc}`)[0] : undefined;
    if (byDoc) return { match: byDoc, differs: !c.tokens.some((t) => byDoc.tokens.includes(t)) };
    let homonym: Candidate | undefined;
    const conflicts = (o: Candidate) => (!!c.doc && !!o.doc && c.doc !== o.doc) || (!!c.birthDate && !!o.birthDate && c.birthDate !== o.birthDate);
    for (const o of get(`n:${c.tokens.join(' ')}`)) {
      if (!conflicts(o)) return { match: o, differs: false };
      homonym ??= o;
    }
    // "Juan Pérez" y "Juan Carlos Pérez" con el mismo teléfono son la misma persona.
    const related = [c.email && `e:${c.email}`, ...c.phones.map((p) => `p:${p}`), c.birthDate && `b:${c.birthDate}`].flatMap((k) => (k ? get(k) : []));
    const same = related.find((o) => contained(c.tokens, o.tokens) && !conflicts(o));
    if (same) return { match: same, differs: false };
    return homonym ? { homonym } : null;
  }
}

/** Uno de los nombres contiene al otro, con al menos dos palabras en común. */
function contained(a: string[], b: string[]) {
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  return short.length >= 2 && short.every((t) => long.includes(t));
}

const ANONYMOUS = /^(anonimo|anonima|nn|n n|varios|varias|general|culto|iglesia|congregacion|sin nombre|s n|otros|todos|hermanos)\b/;

/** Cruza lo interpretado con lo que la iglesia ya tiene y decide qué hacer con cada fila. No escribe nada. */
export async function buildPlan(db: Db, churchId: string, user: AuthUser, data: Interpretation, options: ImportOptions): Promise<Plan> {
  const refs = await loadRefs(db, churchId, user);
  const plan: Plan = {
    members: [],
    transactions: [],
    values: [],
    creates: { statuses: [], ministries: [], families: [], categories: [], accounts: [] },
    refs,
    fingerprint: '',
  };
  const values = new Map<string, ValueChoice>();
  const exclude = new Set(options.exclude);
  const force = new Set(options.force);
  const settings = new Map(data.tables.map((t) => [t.id, t.settings]));
  const permissions = creatable(user);

  /** Registra un valor de la planilla y devuelve a qué corresponde: lo elegido por la persona o lo sugerido. */
  const choose = (choice: Omit<ValueChoice, 'count' | 'target'>, valid: (target: string) => boolean, suggest: () => string) => {
    const known = values.get(choice.key);
    if (known) {
      known.count++;
      return known.target;
    }
    const chosen = options.values[choice.key];
    const target = chosen && valid(chosen) ? chosen : suggest();
    values.set(choice.key, { ...choice, count: 1, target });
    return target;
  };

  const createOnce = <T extends Ref>(list: T[], name: string, extra: Omit<T, keyof Ref>, same: (r: T) => boolean): string => {
    const found = list.find(same);
    if (found) return found.id;
    const ref = { id: randomUUID(), name, isNew: true, ...extra } as T;
    list.push(ref);
    return ref.id;
  };

  // Personas

  const statusFor = (raw: string): string | null => {
    const key = nameMatchKey(raw);
    const target = choose(
      { key: `status:${key}`, kind: 'status', label: raw },
      (t) => t === 'ignore' || (t === 'new' && permissions.statuses) || refs.statuses.some((s) => s.id === t),
      () => {
        const exact = refs.statuses.find((s) => nameMatchKey(s.name) === key);
        const equivalent = exact ?? refs.statuses.find((s) => s.name === inferStatus(raw));
        return equivalent?.id ?? (permissions.statuses && raw.length >= 2 && raw.length <= 40 ? 'new' : 'ignore');
      },
    );
    if (target === 'ignore') return null;
    if (target !== 'new') return target;
    return createOnce(plan.creates.statuses, titleCase(raw).slice(0, 40), {}, (r) => nameMatchKey(r.name) === key);
  };

  const ministryFor = (raw: string): string | null => {
    const key = nameMatchKey(raw);
    const target = choose(
      { key: `ministry:${key}`, kind: 'ministry', label: raw },
      (t) => t === 'ignore' || (t === 'new' && permissions.ministries) || refs.ministries.some((m) => m.id === t),
      () => refs.ministries.find((m) => nameMatchKey(m.name) === key)?.id ?? (permissions.ministries && raw.length >= 2 && raw.length <= 80 ? 'new' : 'ignore'),
    );
    if (target === 'ignore') return null;
    if (target !== 'new') return target;
    return createOnce(plan.creates.ministries, titleCase(raw).slice(0, 80), {}, (r) => nameMatchKey(r.name) === key);
  };

  const familyFor = (raw: string): string => {
    const key = familyKey(raw);
    const existing = refs.families.find((f) => familyKey(f.name) === key);
    return existing?.id ?? createOnce(plan.creates.families, raw.slice(0, 80), {}, (r) => familyKey(r.name) === key);
  };

  const people = new People();
  const everyone: Candidate[] = [];
  for (const m of refs.members) {
    const c = candidate(m.id, m, m, null);
    people.add(c);
    everyone.push(c);
  }

  const scope = user.campusScopes.MEMBERS;
  const campuses = refs.campuses.filter((c) => !scope || scope.includes(c.id));
  const primaries: PlannedMember[] = [];
  for (const original of data.members) {
    const draft: MemberDraft = { ...original, statuses: [...original.statuses], ministries: [...original.ministries], notes: [...original.notes] };
    const p: PlannedMember = { draft, action: 'create', issues: [...draft.issues], id: randomUUID(), campusId: null, familyId: null, statusIds: [], ministryIds: [], patch: {} };
    plan.members.push(p);
    if (exclude.has(draft.key)) {
      p.action = 'excluded';
      continue;
    }

    const tableCampus = settings.get(draft.table)?.campusId;
    const named = draft.campus ? campuses.find((c) => nameMatchKey(c.name) === nameMatchKey(draft.campus!)) : undefined;
    if (draft.campus && !named) {
      draft.notes.push(`Sede: ${draft.campus}`);
      if (refs.church.campusesEnabled) p.issues.push({ level: 'warning', text: `No existe la sede "${draft.campus}": queda en las notas` });
    }
    p.campusId = named?.id ?? campuses.find((c) => c.id === tableCampus)?.id ?? (scope?.length === 1 ? (campuses.find((c) => c.id === scope[0])?.id ?? null) : null);
    if (scope && !p.campusId) p.issues.push({ level: 'error', text: 'Elige la sede para esta tabla' });
    if (p.issues.some((i) => i.level === 'error')) {
      p.action = 'error';
      continue;
    }

    const c = candidate(p.id, draft, null, p);
    const found = force.has(draft.key) ? null : people.find(c);
    if (found && 'homonym' in found) p.issues.push({ level: 'warning', text: `Se llama igual que ${found.homonym.name}${found.homonym.existing ? ', que ya está en Kahal' : ''}, pero con otro documento o nacimiento` });
    if (found && 'match' in found) {
      const { match } = found;
      if (found.differs) p.issues.push({ level: 'warning', text: `Tiene el mismo documento que ${match.name}` });
      if (match.planned) {
        p.action = 'merged';
        p.id = match.planned.id;
        p.issues.push({ level: 'warning', text: `Está repetida en la planilla (fila ${match.planned.draft.row}): se unen sus datos` });
        mergeInto(match.planned.draft, draft);
        match.planned.campusId ??= p.campusId;
        continue;
      }
      p.id = match.id;
      p.action = 'duplicate';
      // Las siguientes filas de la misma persona se unen a esta.
      people.add({ ...c, id: match.id, planned: p, existing: match.existing });
      match.planned = p;
    } else {
      people.add(c);
      everyone.push(c);
    }
    primaries.push(p);
  }

  const byId = new Map(refs.members.map((m) => [m.id, m]));
  for (const p of primaries) {
    const existing = byId.get(p.id);
    if (existing && options.duplicates === 'skip') continue;
    const statuses = p.draft.statuses.map((raw) => ({ raw, id: statusFor(raw) }));
    const ministries = p.draft.ministries.map((raw) => ({ raw, id: ministryFor(raw) }));
    p.statusIds = [...new Set(statuses.flatMap((s) => s.id ?? []))];
    p.ministryIds = [...new Set(ministries.flatMap((m) => m.id ?? []))];
    for (const s of statuses) if (!s.id) p.draft.notes.push(`Estado: ${s.raw}`);
    for (const m of ministries) if (!m.id) p.draft.notes.push(`Ministerio: ${m.raw}`);
    if (p.draft.family && !existing?.familyId) p.familyId = familyFor(p.draft.family);
    if (existing) {
      if (existing._count.statuses) p.statusIds = [];
      p.ministryIds = p.ministryIds.filter((id) => !existing.ministries.some((m) => m.ministryId === id));
      p.patch = missing(existing, p);
      if (Object.keys(p.patch).length || p.statusIds.length || p.ministryIds.length) p.action = 'update';
    }
  }

  // Finanzas

  const nameOf = new Map<string, Candidate[]>();
  const byToken = new Map<string, Candidate[]>();
  for (const c of everyone) {
    const key = c.tokens.join(' ');
    nameOf.set(key, [...(nameOf.get(key) ?? []), c]);
    for (const t of new Set(c.tokens)) {
      const list = byToken.get(t);
      if (list) list.push(c);
      else byToken.set(t, [c]);
    }
  }
  type Found = { c: Candidate; exact: boolean } | 'many' | null;
  const searched = new Map<string, Found>();
  const findPerson = (name: string): Found => {
    const key = nameKey(name);
    if (!searched.has(key)) searched.set(key, searchPerson(nameTokens(name)));
    return searched.get(key)!;
  };
  const searchPerson = (tokens: string[]): Found => {
    const exact = nameOf.get(tokens.join(' ')) ?? [];
    if (exact.length) return exact.length === 1 ? { c: exact[0], exact: true } : 'many';
    if (tokens.length < 2) return null;
    const near = [...new Set(tokens.flatMap((t) => byToken.get(t) ?? []))].filter((c) => contained(tokens, c.tokens));
    return near.length === 1 ? { c: near[0], exact: false } : near.length ? 'many' : null;
  };

  const base = refs.church.defaultCurrency;
  const financeScope = user.campusScopes.FINANCE;
  const currencyOf = (raw: string | null): Currency | null => {
    if (!raw) return null;
    const upper = raw.toUpperCase();
    return upper in Currency ? (upper as Currency) : null;
  };
  const newAccount = (name: string, currency: Currency) => {
    const campusId = financeScope?.length === 1 ? financeScope[0] : null;
    return createOnce(plan.creates.accounts, name, { currency, campusId }, (r) => norm(r.name) === norm(name) && r.currency === currency);
  };
  const defaultAccount = (tableId: string): string | null => {
    const chosen = settings.get(tableId)?.accountId;
    if (chosen && refs.accounts.some((a) => a.id === chosen)) return chosen;
    const active = refs.accounts.filter((a) => a.active);
    return (active.find((a) => a.currency === base && /caja|efectivo/.test(norm(a.name))) ?? active.find((a) => a.currency === base) ?? active[0])?.id ?? null;
  };
  const accountInfo = (id: string) => refs.accounts.find((a) => a.id === id) ?? plan.creates.accounts.find((a) => a.id === id);

  const accountFor = (d: TxDraft): string | null => {
    const currency = currencyOf(d.currency);
    const fallback = defaultAccount(d.table);
    const fallbackCurrency = (fallback && accountInfo(fallback)?.currency) || base;
    const foreign = currency && currency !== fallbackCurrency ? currency : null;
    const raw = d.account && norm(d.account).length >= 2 ? d.account : null;
    if (!raw && !foreign && fallback) return fallback;
    const wanted = foreign ?? null;
    const fits = (a: { currency: Currency }) => !currency || a.currency === currency;
    const label = raw ?? (foreign ? `Montos en ${foreign}` : 'Cuenta');
    const target = choose(
      { key: `account:${norm(raw ?? '')}${wanted ? `|${wanted}` : ''}`, kind: 'account', label, currency: wanted ?? undefined },
      (t) => (t === 'new' && permissions.accounts) || refs.accounts.some((a) => a.id === t),
      () => {
        const usable = refs.accounts.filter(fits);
        const match = raw
          ? (usable.find((a) => nameMatchKey(a.name) === nameMatchKey(raw)) ?? usable.find((a) => a.active && accountMatches(raw, a.name)))
          : usable.find((a) => a.active);
        return match?.id ?? (permissions.accounts ? 'new' : (fallback ?? 'none'));
      },
    );
    if (target === 'none') return null;
    if (target !== 'new') return target;
    const name = raw ? titleCase(raw).slice(0, 54) : foreign ? `Caja ${foreign}` : 'Caja general';
    return newAccount(raw && wanted ? `${name} ${wanted}` : name, currency ?? fallbackCurrency);
  };

  const categoriesOf = (type: TxType) => refs.categories.filter((c) => c.type === type);
  const categoryNamed = (type: TxType, name: string): FinanceCategory | undefined => categoriesOf(type).find((c) => nameMatchKey(c.name) === nameMatchKey(name));
  const categoryFor = (d: TxDraft, type: TxType): string => {
    const explicit = d.category;
    const name = explicit ?? d.inferred ?? OTHER_CATEGORY[type];
    const other = () => categoryNamed(type, OTHER_CATEGORY[type]) ?? (permissions.categories ? undefined : categoriesOf(type)[0]);
    const target = choose(
      {
        key: `category:${type}:${explicit ? '' : '~'}${nameMatchKey(name)}`,
        kind: 'category',
        type,
        label: explicit ?? (d.inferred ? `${d.inferred} (por la descripción)` : 'Sin categoría'),
      },
      (t) => (t === 'new' && permissions.categories) || categoriesOf(type).some((c) => c.id === t),
      () => {
        if (!explicit) return (categoryNamed(type, name) ?? other())?.id ?? (permissions.categories ? 'new' : 'none');
        const guess = inferCategory(explicit, type);
        return (categoryNamed(type, explicit) ?? (guess ? categoryNamed(type, guess.name) : undefined) ?? (permissions.categories ? undefined : other()))?.id ?? (permissions.categories ? 'new' : 'none');
      },
    );
    if (target === 'none') return '';
    if (target !== 'new') return target;
    const label = explicit ? titleCase(explicit).slice(0, 60) : d.inferred && permissions.categories ? d.inferred : OTHER_CATEGORY[type];
    return createOnce(plan.creates.categories, label, { type }, (r) => r.type === type && nameMatchKey(r.name) === nameMatchKey(label));
  };
  const categoryName = (id: string) => refs.categories.find((c) => c.id === id)?.name ?? plan.creates.categories.find((c) => c.id === id)?.name ?? '';

  for (const draft of data.transactions) {
    const t: PlannedTx = { draft, action: 'create', issues: [...draft.issues], accountId: '', categoryId: '', memberId: null, memberName: null, description: draft.description };
    plan.transactions.push(t);
    if (exclude.has(draft.key)) {
      t.action = 'excluded';
      continue;
    }
    const fail = (text?: string) => {
      if (text) t.issues.push({ level: 'error', text });
      t.action = 'error';
    };
    if (t.issues.some((i) => i.level === 'error') || !draft.type) {
      fail();
      continue;
    }
    t.accountId = accountFor(draft) ?? '';
    const account = accountInfo(t.accountId);
    if (!account) {
      fail('No tienes ninguna cuenta donde registrarlo');
      continue;
    }
    const currency = currencyOf(draft.currency);
    if (currency && account.currency !== currency) {
      fail(`Está en ${currency} y la cuenta ${account.name}, en ${account.currency}`);
      continue;
    }
    t.categoryId = categoryFor(draft, draft.type);
    if (!t.categoryId) {
      fail('No hay ninguna categoría donde registrarlo');
      continue;
    }
    // Lo que decía la planilla no se pierde aunque vaya a una categoría más general.
    if (draft.category && nameMatchKey(draft.category) !== nameMatchKey(categoryName(t.categoryId)) && !norm(t.description).includes(norm(draft.category))) {
      t.description = [draft.category, t.description].filter(Boolean).join(' · ').slice(0, 500);
    }
    if (draft.person) {
      const found = ANONYMOUS.test(norm(draft.person)) ? null : findPerson(draft.person);
      if (found && found !== 'many') {
        t.memberId = found.c.planned?.id ?? found.c.id;
        t.memberName = found.c.name;
        if (!found.exact) t.issues.push({ level: 'warning', text: `"${draft.person}" se asoció a ${found.c.name}` });
      } else {
        if (!norm(t.description).includes(norm(draft.person))) t.description = [draft.person, t.description].filter(Boolean).join(' · ').slice(0, 500);
        if (!ANONYMOUS.test(norm(draft.person))) {
          t.issues.push({ level: 'warning', text: found === 'many' ? `Hay más de un miembro llamado ${draft.person}: el nombre queda en la descripción` : `${draft.person} no está entre los miembros: el nombre queda en la descripción` });
        }
      }
    }
  }
  await markExisting(db, churchId, plan.transactions.filter((t) => t.action === 'create'), force);

  plan.values = [...values.values()];
  plan.fingerprint = fingerprint(plan);
  return plan;
}

/** Lo que esta persona puede crear al importar. Lo común a todas las sedes, solo quien ve toda la iglesia. */
export function creatable(user: AuthUser) {
  return {
    statuses: can(user, Permission.MEMBER_STATUSES_MANAGE),
    ministries: can(user, Permission.MEMBERS_EDIT) && user.campusScopes.MEMBERS === null,
    categories: can(user, Permission.FINANCE_EDIT) && user.campusScopes.FINANCE === null,
    accounts: can(user, Permission.FINANCE_EDIT) && (user.campusScopes.FINANCE === null || user.campusScopes.FINANCE.length === 1),
  };
}

function candidate(
  id: string,
  m: { firstName: string; lastName: string; documentId: string | null; email: string | null; phone: string | null; birthDate: Date | string | null },
  existing: ExistingMember | null,
  planned: PlannedMember | null,
): Candidate {
  const name = `${m.firstName} ${m.lastName.startsWith('(') ? '' : m.lastName}`.trim();
  return {
    id,
    name,
    tokens: nameTokens(name),
    doc: m.documentId && docKey(m.documentId).length >= 5 ? docKey(m.documentId) : '',
    email: (m.email ?? '').toLowerCase(),
    phones: (m.phone ?? '').split(/[/,;]/).map(phoneKey).filter(Boolean),
    birthDate: m.birthDate instanceof Date ? isoDay(m.birthDate) : m.birthDate,
    existing,
    planned,
  };
}

/** Completa una ficha de la planilla con otra fila de la misma persona. */
function mergeInto(target: MemberDraft, other: MemberDraft) {
  for (const f of ['email', 'phone', 'documentId', 'birthDate', 'gender', 'address', 'joinedAt', 'baptismDate', 'baptized', 'family', 'familyRole'] as const) {
    if (target[f] === null && other[f] !== null) Object.assign(target, { [f]: other[f] });
  }
  for (const f of ['statuses', 'ministries', 'notes'] as const) target[f] = [...new Set([...target[f], ...other[f]])];
}

/** Lo que trae la planilla y a la ficha le falta. Nunca pisa un dato que ya está. */
function missing(m: ExistingMember, p: PlannedMember): Prisma.MemberUncheckedUpdateInput {
  const out: Prisma.MemberUncheckedUpdateInput = {};
  const d = p.draft;
  const empty = (v: unknown) => v === null || v === '';
  // Si tiene cuenta, el email y el teléfono los maneja la propia persona.
  if (!m.userId && empty(m.email) && d.email) out.email = d.email;
  if (!m.userId && empty(m.phone) && d.phone) out.phone = d.phone;
  if (empty(m.documentId) && d.documentId) out.documentId = d.documentId;
  if (empty(m.address) && d.address) out.address = d.address;
  if (empty(m.familyRole) && d.familyRole) out.familyRole = d.familyRole;
  if (m.gender === null && d.gender) out.gender = d.gender;
  if (m.baptized === null && d.baptized !== null) out.baptized = d.baptized;
  if (!m.birthDate && d.birthDate) out.birthDate = parseDay(d.birthDate);
  if (!m.joinedAt && d.joinedAt) out.joinedAt = parseDay(d.joinedAt);
  if (!m.baptismDate && d.baptismDate) out.baptismDate = parseDay(d.baptismDate);
  if (!m.familyId && p.familyId) out.familyId = p.familyId;
  if (!m.campusId && p.campusId) out.campusId = p.campusId;
  if (empty(m.notes) && d.notes.length) out.notes = notesText(d.notes);
  return out;
}

export const notesText = (notes: string[]) => [...new Set(notes)].join('\n').slice(0, 2000) || null;

/** Marca los movimientos que ya están registrados. Dos iguales en la planilla no son repetidos: cuenta cuántos hay. */
async function markExisting(db: Db, churchId: string, list: PlannedTx[], force: Set<string>) {
  if (!list.length) return;
  const dates = list.map((t) => t.draft.date!).sort();
  const rows = await db.transaction.findMany({
    where: { churchId, accountId: { in: [...new Set(list.map((t) => t.accountId))] }, date: { gte: parseDay(dates[0]), lte: parseDay(dates[dates.length - 1]) } },
    select: { accountId: true, type: true, date: true, amount: true, description: true, memberId: true },
  });
  const key = (accountId: string, type: string, date: string, amount: number, description: string | null) => [accountId, type, date, amount.toFixed(2), norm(description)].join('|');
  const counts = new Map<string, number>();
  for (const r of rows) {
    const k = key(r.accountId, r.type, isoDay(r.date), r.amount.toNumber(), r.description);
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  for (const t of list) {
    const k = key(t.accountId, t.draft.type!, t.draft.date!, t.draft.amount, t.description);
    const n = counts.get(k) ?? 0;
    if (!n || force.has(t.draft.key)) continue;
    counts.set(k, n - 1);
    t.action = 'duplicate';
  }
}

/** Los ids nuevos cambian en cada cálculo: no cuentan, pero sus nombres sí. */
function fingerprint(plan: Plan): string {
  const news = new Map(Object.entries(plan.creates).flatMap(([kind, list]) => list.map((r) => [r.id, `new:${kind}:${r.name}`] as const)));
  for (const m of plan.members) if (m.action === 'create') news.set(m.id, `new:member:${m.draft.key}`);
  const id = (x: string | null) => (x ? (news.get(x) ?? x) : x);
  const data = {
    members: plan.members.map((m) => [m.draft.key, m.action, m.action === 'update' ? m.patch : m.draft, id(m.action === 'duplicate' || m.action === 'excluded' || m.action === 'error' ? null : m.id), m.campusId, id(m.familyId), m.statusIds.map(id), m.ministryIds.map(id)]),
    transactions: plan.transactions.map((t) => [t.draft, t.action, id(t.accountId), id(t.categoryId), id(t.memberId), t.description]),
  };
  const json = JSON.stringify(data, (_, v: unknown) => (typeof v === 'string' ? (news.get(v) ?? v) : v));
  return createHash('sha256').update(json).digest('hex');
}
