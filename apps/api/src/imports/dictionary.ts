import { norm, stem } from './text';

/** Vocabulario de las planillas de iglesias: cómo suelen llamar a cada dato. */

export type Kind = 'members' | 'finance' | 'ignore';
export type TxType = 'INCOME' | 'EXPENSE';

export const MEMBER_FIELDS = {
  fullName: 'Nombre completo',
  firstName: 'Nombre',
  lastName: 'Apellido',
  secondLastName: 'Segundo apellido',
  email: 'Email',
  phone: 'Teléfono',
  documentId: 'Documento',
  birthDate: 'Fecha de nacimiento',
  gender: 'Sexo',
  address: 'Dirección',
  joinedAt: 'Fecha de ingreso',
  baptized: 'Bautizado/a (sí o no)',
  baptismDate: 'Fecha de bautismo',
  family: 'Familia',
  familyRole: 'Parentesco',
  campus: 'Sede',
  status: 'Estado',
  statusMark: 'Estado (columna con marcas)',
  ministry: 'Ministerio',
  ministryMark: 'Ministerio (columna con marcas)',
  notes: 'Guardar en notas',
  ignore: 'No importar',
} as const;

export const FINANCE_FIELDS = {
  date: 'Fecha o día',
  month: 'Mes',
  year: 'Año',
  income: 'Ingresos (monto)',
  expense: 'Egresos (monto)',
  amount: 'Monto',
  type: 'Tipo (ingreso o egreso)',
  category: 'Categoría',
  categoryAmount: 'Montos de esta categoría',
  periodAmount: 'Montos de este mes',
  description: 'Descripción',
  detail: 'Agregar a la descripción',
  person: 'Miembro',
  account: 'Cuenta',
  currency: 'Moneda',
  reference: 'Comprobante',
  ignore: 'No importar',
} as const;

export type MemberField = keyof typeof MEMBER_FIELDS;
export type FinanceField = keyof typeof FINANCE_FIELDS;
export type Field = MemberField | FinanceField;

/** Datos que pueden venir repartidos en varias columnas. El resto admite una sola. */
export const REPEATABLE = new Set<Field>([
  'phone', 'address', 'ministry', 'ministryMark', 'status', 'statusMark', 'notes', 'ignore',
  'income', 'expense', 'amount', 'categoryAmount', 'periodAmount', 'description', 'detail',
]);

export const AMOUNT_FIELDS = new Set<Field>(['income', 'expense', 'amount', 'categoryAmount', 'periodAmount']);

type Rule<F> = [RegExp, F];

const MEMBER_RULES: Rule<MemberField>[] = [
  [/^(n|no|nro|num|numero|id|item|orden|cod|codigo|n de orden|nro de orden|n orden)$/, 'ignore'],
  [/emergencia|lugar de nac|nacionalidad|estado civil|tipo (de )?doc|^edad|conyuge|espos[oa]|^hijos?( as)?$|conversion|convertid|grupo sanguineo|bautizado en|pastor que/, 'notes'],
  [/^(segundo apellido|apellido materno|materno|2 apellido)$/, 'secondLastName'],
  [/apellidos?.*nombres?|nombres?.*apellidos?|^nombre completo|^nombre y ap|^(miembros?|herman[oa]s?|integrantes?|personas?|participantes?|discipulos?|asistentes?|listado|nomina)$|^nombres? (de los |del |de la )?(miembro|herman|integrante|persona)/, 'fullName'],
  [/^(primer )?apellidos?( paterno)?$|^paterno$|^surname$|^last name$/, 'lastName'],
  [/^(primer )?nombres?( de pila)?$|^first name$|^name$/, 'firstName'],
  [/mail|correo/, 'email'],
  [/\b(tel|tels|telf|telefono|telefonos|cel|celu|celular|celulares|movil|whatsapp|wsp|wpp|wa|fono|contacto|phone)\b/, 'phone'],
  [/\b(dni|d n i|documento|documentos|doc|rut|run|cedula|ci|c i|cc|cuil|curp|identidad|identificacion|pasaporte)\b/, 'documentId'],
  [/(fecha|dia|f|fec|fch)\b.*\bbaut|baut\w*.*\b(fecha|dia)\b/, 'baptismDate'],
  [/\bbaut/, 'baptized'],
  [/\b(nac|nacimiento|nacim|nacio|cumple|cumpleanos|natalicio|birthday)\b/, 'birthDate'],
  [/^(sexo|genero|sex)$/, 'gender'],
  [/direcc|domicilio|^dir$|^calle|\b(ciudad|localidad|barrio|comuna|municipio|provincia|departamento de residencia)\b/, 'address'],
  [/ingreso|\b(alta|incorporacion|membresia desde|miembro desde|fecha (de )?membresia|desde cuando|llegada)\b|^desde$/, 'joinedAt'],
  [/parentesco|rol familiar|vinculo|relacion/, 'familyRole'],
  [/famil|hogar/, 'family'],
  [/^(sede|campus|anexo|filial|congregacion|templo|local|iglesia)$/, 'campus'],
  [/^(estado|situacion|condicion|categoria|estatus|status|membresia|tipo|tipo de miembro|clasificacion|estado (de |en la |del )?(miembro|iglesia|membresia)|activo inactivo)$/, 'status'],
  [/ministerio|departamento|\b(cargo|cargos|funcion|grupo|grupos|celula|privilegio|liderazgo|area|equipo|servicio|servicios|sirve en|donde sirve)\b/, 'ministry'],
  [/observ|^notas?$|coment|detalle|profesion|ocupacion|oficio|estudios|^edad$|talento/, 'notes'],
];

const FINANCE_RULES: Rule<FinanceField>[] = [
  [/^(n|no|nro|num|numero|id|item|orden|n de orden)$|saldo|acumulad|^balance$|^diferencia$|^resultado$/, 'ignore'],
  [/^(tipo|tipo de movimiento|movimiento|ingreso egreso|entrada salida|clase|i e|e s|ing egr)$/, 'type'],
  [/^(fecha|fec|fch|dia|date)\b/, 'date'],
  [/^mes$/, 'month'],
  [/^(ano|year|ejercicio)$/, 'year'],
  [/moneda|divisa/, 'currency'],
  [/comprob|recibo|factura|referenc|boleta|operacion|cheque|ticket|voucher/, 'reference'],
  [/forma de pago|medio|metodo|modalidad|^(cuenta|caja|banco|fondo)( bancaria| origen)?$/, 'account'],
  [/categ|rubro|clasific|cuenta contable|^cuentas?$|^(tipo|clase) de (ingreso|egreso|gasto|ofrenda|aporte)|^destino$|^motivo$|^partida$|^item de gasto$/, 'category'],
  [/^(ingresos?|entradas?|haberes|creditos?|abonos?|debe|recaudado|recaudacion|cobrado|monto (de )?ingresos?|total ingresos?|ingresos? (en )?(pesos|efectivo|ars|usd))$/, 'income'],
  [/^(egresos?|gastos?|salidas?|debitos?|haber|pagos?|retiros?|pagado|monto (de )?(egresos?|gastos?)|total (egresos?|gastos?)|(egresos?|gastos?) (en )?(pesos|efectivo|ars|usd))$/, 'expense'],
  [/\b(monto|montos|importe|importes|valor|valores|suma|pesos|dinero|dolares|usd|total|cantidad|aporte|aporto|cuanto)\b/, 'amount'],
  [/miembro|herman[oa]|nombre|apellido|diezmante|aportante|donante|ofrendante|diezmador|^persona$/, 'person'],
  [/proveedor|beneficiario|recibido de|pagado a|responsable|observ|^notas?$|coment/, 'detail'],
  [/concepto|descrip|detalle|glosa|asunto|^gasto$|^item$/, 'description'],
];

/** Peso de cada campo al decidir si una tabla es de personas o de dinero. */
export const MEMBER_WEIGHT: Partial<Record<MemberField, number>> = {
  fullName: 2, firstName: 1.5, lastName: 2, email: 3, phone: 3, documentId: 2, birthDate: 3, gender: 2, address: 2, joinedAt: 1,
  baptized: 3, baptismDate: 3, family: 2, familyRole: 1, status: 1, ministry: 1, ministryMark: 1, campus: 0.5,
};
export const FINANCE_WEIGHT: Partial<Record<FinanceField, number>> = {
  income: 3, expense: 3, amount: 3, categoryAmount: 3, periodAmount: 3, date: 1.5, month: 1, type: 0.5, category: 1, description: 1, person: 0.5, account: 1, reference: 1, currency: 1,
};

export function guessField(header: string, kind: 'members' | 'finance'): Field | null {
  const raw = header.trim();
  if (kind === 'finance' && /^(\$|u\$s|us\$|ars|usd|s\/|bs\.?|gs\.?|clp)$/i.test(raw)) return 'amount';
  const n = norm(raw);
  if (!n) return /^[#°º]+$/.test(raw) ? 'ignore' : null;
  if (n.length > 60) return null;
  const rules: Rule<Field>[] = kind === 'members' ? MEMBER_RULES : FINANCE_RULES;
  const hit = rules.find(([re]) => re.test(n))?.[1] ?? null;
  if (kind === 'finance') {
    if (hit === 'amount' && /^(sub ?)?total/.test(n)) return 'ignore';
    // "Diezmos", "Ofrenda misionera": la columna es una categoría.
    if ((!hit || hit === 'amount') && inferCategory(raw)) return 'categoryAmount';
  }
  return hit;
}

/** Indica si un texto habla de ingresos o de egresos ("EGRESOS", "Gastos de marzo"). */
export function typeHint(text: string): TxType | null {
  const n = norm(text);
  const income = /\b(ingresos?|entradas?|recaudaci\w+|diezmos?|ofrendas?)\b/.test(n);
  const expense = /\b(egresos?|gastos?|salidas?|pagos)\b/.test(n);
  return income === expense ? null : income ? 'INCOME' : 'EXPENSE';
}

export function readType(text: string): TxType | null {
  const n = norm(text);
  if (!n) return text.trim() === '+' ? 'INCOME' : /^[-–]$/.test(text.trim()) ? 'EXPENSE' : null;
  if (/^(i|in|ing|e?ntrada|ingresos?|entradas?|credito|abono|deposito|cobro)\b/.test(n)) return 'INCOME';
  if (/^(e|eg|egr|s|sal|egresos?|gastos?|salidas?|debito|pago|retiro|extraccion)\b/.test(n)) return 'EXPENSE';
  return typeHint(text);
}

interface CategoryRule {
  re: RegExp;
  type: TxType | null;
  /** Nombre de la categoría inicial de Kahal que le corresponde. */
  income?: string;
  expense?: string;
}

const CATEGORY_RULES: CategoryRule[] = [
  { re: /\bdiezm/, type: 'INCOME', income: 'Diezmos' },
  { re: /\b(ofrenda|of)\b.*\b(especial|pro|templo|construccion|amor|mision\w*)\b|\bprimicia|\bpro templo\b|\bpacto/, type: 'INCOME', income: 'Ofrendas especiales' },
  { re: /\bofrend|\bcolecta|\balfoli/, type: 'INCOME', income: 'Ofrendas' },
  { re: /\bdonaci|\bdonativ|\baporte|\bcontribuci/, type: 'INCOME', income: 'Donaciones' },
  { re: /\balquiler|\barriendo|\brenta\b/, type: 'EXPENSE', expense: 'Alquiler' },
  { re: /\b(luz|electricidad|energia|gas|agua|internet|wifi|telefono|telefonia|celular|cable|servicios?|expensas)\b/, type: 'EXPENSE', expense: 'Servicios' },
  { re: /\bsueldo|\bhonorari|\bsalario|\bsosten|\bviatico|\bpastor|\bpredicador|\borador\b|\bjornal/, type: 'EXPENSE', expense: 'Sueldos y honorarios' },
  { re: /\bmanten|\brepara|\barreglo|\bpintura|\bplomer|\blimpieza|\bferreter|\bconstrucci|\bobra\b|\bmateriales\b/, type: 'EXPENSE', expense: 'Mantenimiento' },
  { re: /\bmision/, type: 'EXPENSE', income: 'Ofrendas especiales', expense: 'Misiones' },
  { re: /\bayuda|\bbenevol|\basistencia social|\baccion social|\bcanasta|\bcomedor|\bmercaderia|\bobra social/, type: 'EXPENSE', expense: 'Ayuda social' },
  { re: /\bequip|\bsonido|\binstrument|\bmicrofon|\bcomputador|\bproyector|\bmueble|\bsillas?\b/, type: 'EXPENSE', expense: 'Equipamiento' },
  { re: /\bevento|\bcena\b|\brifa|\bkermes|\bferia\b|\bventas?\b|\bbuffet|\bbazar|\bretiro espiritual|\bcampamento|\bcongreso/, type: null, income: 'Eventos', expense: 'Eventos' },
  { re: /\bimpuesto|\bcomision|\bbancari|\blibreri|\bpapel|\bimprenta|\bcombustible|\bnafta|\bflete|\bseguro\b|\bcompra/, type: 'EXPENSE', expense: 'Otros egresos' },
];

/** Deduce la categoría por el texto. Con `type`, solo entre las de ese tipo. */
export function inferCategory(text: string, type?: TxType | null): { name: string; type: TxType | null } | null {
  const n = norm(text);
  if (!n) return null;
  for (const r of CATEGORY_RULES) {
    if (!r.re.test(n)) continue;
    const t = type ?? r.type;
    const name = t === 'INCOME' ? r.income : t === 'EXPENSE' ? r.expense : r.income;
    if (name) return { name, type: r.type };
  }
  return null;
}

export const OTHER_CATEGORY: Record<TxType, string> = { INCOME: 'Otros ingresos', EXPENSE: 'Otros egresos' };

// Estados y ministerios

const STATUS_WORDS: [RegExp, string][] = [
  [/^(inactiv|baja|alejad|pasiv|apartad|retirad|trasladad|fallecid|excluid)/, 'Inactivo'],
  [/^(visita|invitad|nuev)/, 'Visitante'],
  [/^(asistent|simpatizant|congregant|oyent)/, 'Asistente'],
  [/^bautizad/, 'Bautizado'],
  [/^(miembr|activ|plena comunion|en comunion)/, 'Miembro'],
];

/** Estado inicial de Kahal que equivale a lo escrito. */
export const inferStatus = (text: string) => STATUS_WORDS.find(([re]) => re.test(norm(text)))?.[1] ?? null;

const MINISTRY_WORDS =
  /\b(jovenes|juvenil|juventud|adolescentes|prejuveniles|ninos|infantil|escuela dominical|escuelita|damas|mujeres|hombres|varones|caballeros|matrimonios|alabanza|musica|coro|adoracion|ujieres|diaconos|diaconado|intercesion|oracion|evangelismo|misiones|multimedia|sonido|medios|bienvenida|consolidacion|lideres|maestros|limpieza|cocina|danza|teatro)\b/;

export const isMinistryName = (text: string) => MINISTRY_WORDS.test(norm(text));

const ACCOUNT_WORDS: [RegExp, RegExp][] = [
  [/efectivo|caja|contado|cash/, /caja|efectivo/],
  [/banc|transfer|deposito|cuenta corriente|caja de ahorro|debito|tarjeta|cbu/, /banc/],
];

export const accountMatches = (text: string, accountName: string) => {
  const t = norm(text);
  const a = norm(accountName);
  return ACCOUNT_WORDS.some(([re, target]) => re.test(t) && target.test(a));
};

/** Sin prefijo: "Familia Pérez", "Flia. Pérez" y "Pérez" son la misma familia. */
export const familyKey = (text: string) => stemFamily(text) || norm(text);
const stemFamily = (text: string) => norm(text).replace(/^(familia|flia|fam|grupo familiar)\s+/, '');

/** Para igualar nombres de categorías, estados y ministerios. */
export const nameMatchKey = (text: string) => stem(text.replace(/^(ministerio|grupo|departamento|equipo)\s+(de\s+(los\s+|las\s+|la\s+)?)?/i, ''));
