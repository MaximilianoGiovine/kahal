/** Lectura de valores sueltos de una planilla: fechas, montos, nombres, sí/no. Funciones puras. */

export type Cell = string | number | boolean | Date | null;

/** Para comparar textos: minúsculas, sin tildes ni signos, espacios simples. */
export function norm(v: unknown): string {
  if (v === null || v === undefined) return '';
  return String(v)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function cellText(c: Cell | undefined): string {
  if (c === null || c === undefined) return '';
  if (c instanceof Date) return isoDay(c).split('-').reverse().join('/');
  if (typeof c === 'boolean') return c ? 'Sí' : 'No';
  if (typeof c === 'number') return String(Math.round(c * 1e6) / 1e6);
  return c.replace(/\s+/g, ' ').trim();
}

export const isoDay = (d: Date) => d.toISOString().slice(0, 10);

// Fechas

const MONTH_NAMES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const OTHER_MONTHS: Record<string, number> = {
  jan: 1, apr: 4, aug: 8, dec: 12, set: 9, sept: 9, setiembre: 9,
  january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12,
};

/** Número de mes de una palabra suelta ("ene", "Enero", "sept"), o null. */
export function monthOf(word: string): number | null {
  const w = norm(word);
  if (w.length < 3) return null;
  if (OTHER_MONTHS[w]) return OTHER_MONTHS[w];
  const i = MONTH_NAMES.findIndex((m) => m === w || (w.length <= 4 && m.startsWith(w)));
  return i >= 0 ? i + 1 : null;
}

/** Mes y año mencionados en un texto: "Enero 2024", "03-2024", "Tesorería 2023". */
export function periodOf(text: string): { month?: number; year?: number } {
  const n = norm(text);
  const out: { month?: number; year?: number } = {};
  const year = /(?:^|\D)((?:19|20)\d{2})(?:\D|$)/.exec(n);
  if (year) out.year = Number(year[1]);
  const months = n
    .split(' ')
    .map((w) => monthOf(w.replace(/\d+/g, '')))
    .filter((m): m is number => m !== null);
  if (new Set(months).size === 1) {
    out.month = months[0];
    const short = /[a-z] ?(\d{2})$/.exec(n);
    if (!out.year && short) out.year = 2000 + Number(short[1]);
  } else if (!months.length) {
    const numeric = /^(\d{1,2}) (?:19|20)\d{2}$/.exec(n);
    if (numeric && Number(numeric[1]) >= 1 && Number(numeric[1]) <= 12) out.month = Number(numeric[1]);
  }
  return out;
}

export type DateOrder = 'dmy' | 'mdy';

export interface DateHints {
  order?: DateOrder;
  /** Mes y año del contexto (nombre de la hoja, título), para fechas incompletas. */
  month?: number;
  year?: number;
  /** Nacimientos: "45" es 1945 y nunca una fecha futura. */
  past?: boolean;
}

export type DateResult = { date: string } | { partial: string } | { error: true } | null;

function build(y: number, m: number, d: number): DateResult {
  if (!(y >= 1900 && y <= 2100 && m >= 1 && m <= 12 && d >= 1)) return { error: true };
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return { error: true };
  return { date: isoDay(date) };
}

function fullYear(text: string, past?: boolean): number {
  const n = Number(text);
  if (text.length > 2) return n;
  const limit = new Date().getUTCFullYear() + (past ? 0 : 1);
  return 2000 + n > limit ? 1900 + n : 2000 + n;
}

const NO_DATE = new Set(['s d', 'sd', 'n a', 'na', 'no', 'no sabe', 'sin dato', 'sin datos', 'no tiene', 'desconocido']);

export function readDate(v: Cell | undefined, h: DateHints = {}): DateResult {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'boolean') return { error: true };
  if (v instanceof Date) return build(v.getUTCFullYear(), v.getUTCMonth() + 1, v.getUTCDate());
  if (typeof v === 'number') return readNumber(v, h);
  const raw = v.trim();
  if (/^[-–—./?\s]*$/.test(raw) || NO_DATE.has(norm(raw))) return null;
  if (/^\d+([.,]\d+)?$/.test(raw) && raw.length !== 8 && !/^\d{1,2}[.]\d{1,2}$/.test(raw)) return readNumber(Number(raw.replace(',', '.')), h);

  const compact = /^(\d{2})(\d{2})(\d{4})$/.exec(raw);
  if (compact) return build(Number(compact[3]), Number(compact[2]), Number(compact[1]));
  const iso = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(raw);
  if (iso) return build(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  const numeric = /^(?:[a-záéíóú.]+,?\s+)?(\d{1,2})\s*[-/.\s]\s*(\d{1,2})\s*[-/.\s]\s*(\d{4}|\d{2})(?:\D.*)?$/i.exec(raw);
  if (numeric) {
    const a = Number(numeric[1]);
    const b = Number(numeric[2]);
    const y = fullYear(numeric[3], h.past);
    // Si un número no puede ser mes, el orden es evidente aunque la columna diga otra cosa.
    if (b > 12 && a <= 12) return build(y, a, b);
    if (a > 12) return build(y, b, a);
    return h.order === 'mdy' ? build(y, a, b) : build(y, b, a);
  }
  const named = /^(?:[a-záéíóú.]+,?\s+)?(\d{1,2})\s*(?:de\s|[-/.\s])?\s*([a-záéíóú]{3,})\.?\s*(?:del?\s|[-/.,\s])*\s*(\d{4}|\d{2})?$/i.exec(raw);
  if (named) {
    const m = monthOf(named[2]);
    if (m && named[3]) return build(fullYear(named[3], h.past), m, Number(named[1]));
    if (m) return withYear(m, Number(named[1]), h);
  }
  const monthFirst = /^([a-záéíóú]{3,})\.?\s+(\d{1,2}),?\s+(?:del?\s+)?(\d{4})$/i.exec(raw);
  const firstMonth = monthFirst && monthOf(monthFirst[1]);
  if (monthFirst && firstMonth) return build(Number(monthFirst[3]), firstMonth, Number(monthFirst[2]));
  const dayMonth = /^(\d{1,2})\s*[-/.]\s*(\d{1,2})$/.exec(raw);
  if (dayMonth) {
    let d = Number(dayMonth[1]);
    let m = Number(dayMonth[2]);
    if (m > 12 || (h.order === 'mdy' && d <= 12)) [d, m] = [m, d];
    return m >= 1 && m <= 12 && d >= 1 && d <= 31 ? withYear(m, d, h) : { error: true };
  }
  if (!h.past) {
    const p = periodOf(raw);
    const year = p.year ?? h.year;
    if (p.month && year) return build(year, p.month, 1);
  }
  return { error: true };
}

function withYear(m: number, d: number, h: DateHints): DateResult {
  if (h.past || !h.year) return { partial: `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}` };
  return build(h.year, m, d);
}

function readNumber(n: number, h: DateHints): DateResult {
  if (n === 0) return null;
  if (Number.isInteger(n) && n >= 1 && n <= 31 && !h.past) return h.month && h.year ? build(h.year, h.month, n) : { error: true };
  if (Number.isInteger(n) && n >= 1900 && n <= 2100) return { partial: String(n) };
  // Fecha de Excel guardada como número.
  if (n >= 3000 && n <= 73415) return { date: isoDay(new Date((Math.floor(n) - 25569) * 86_400_000)) };
  return { error: true };
}

const DAY_MONTH_YEAR = /^\s*(\d{1,2})[-/.](\d{1,2})[-/.]\d{2,4}/;

/** Orden día/mes de una columna, según las fechas escritas como texto que admiten uno solo. */
export function dateOrderOf(values: Cell[]): DateOrder {
  let dmy = 0;
  let mdy = 0;
  for (const v of values) {
    const m = typeof v === 'string' ? DAY_MONTH_YEAR.exec(v) : null;
    if (!m) continue;
    if (Number(m[1]) > 12) dmy++;
    else if (Number(m[2]) > 12) mdy++;
  }
  return mdy > dmy ? 'mdy' : 'dmy';
}

/**
 * Un Excel configurado en inglés convierte "05/03/2020" en 3 de mayo y deja "25/03/2020" como texto.
 * Se nota porque ninguna fecha real pasa del día 12 y todos los textos sí.
 */
export function swappedDates(values: Cell[]): boolean {
  let dates = 0;
  let texts = 0;
  for (const v of values) {
    if (v instanceof Date) {
      if (v.getUTCDate() > 12) return false;
      dates++;
    } else if (typeof v === 'string') {
      const m = DAY_MONTH_YEAR.exec(v);
      if (!m) continue;
      if (Number(m[1]) <= 12) return false;
      texts++;
    }
  }
  return dates >= 5 && texts >= 2;
}

export const swapDate = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCDate() - 1, d.getUTCMonth() + 1));

// Montos

const USD = /u\$s|us\$|usd|u\$d|d[oó]lar/i;

export const mentionsUsd = (text: string) => USD.test(text);

export type MoneyResult = { amount: number; currency?: 'USD' } | { error: true } | null;

export function readMoney(v: Cell | undefined): MoneyResult {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? { amount: round2(v) } : { error: true };
  if (v instanceof Date || typeof v === 'boolean') return { error: true };
  const currency = mentionsUsd(v) ? ('USD' as const) : undefined;
  let s = v.replace(/u\$s|us\$|usd|u\$d|d[oó]lares|d[oó]lar|ars|clp|cop|mxn|pen|uyu|pyg|gs\.?|bs\.?|r\$|s\/\.?|\$|€|pesos|[\s']/gi, '');
  if (/^[-–—.]*$/.test(s)) return null;
  const negative = /^\(.*\)$/.test(s) || /^[-–−]/.test(s) || /\d[-−]$/.test(s);
  s = s.replace(/[()+–−]/g, '').replace(/^-|-$/g, '').replace(/[.,]$/, '');
  if (!/^\d[\d.,]*$/.test(s)) return { error: true };
  const dot = s.lastIndexOf('.');
  const comma = s.lastIndexOf(',');
  if (dot >= 0 && comma >= 0) {
    s = dot > comma ? s.replace(/,/g, '') : s.replace(/\./g, '').replace(',', '.');
  } else if (dot >= 0 || comma >= 0) {
    const parts = s.split(dot >= 0 ? '.' : ',');
    // "1.500" y "1.500.000" son miles; "1500,5" y "12.50" son decimales.
    const thousands = parts.slice(1).every((p) => p.length === 3) && parts[0].length <= 3 && parts[0] !== '0';
    if (parts.length > 2 && !thousands) return { error: true };
    s = thousands ? parts.join('') : parts.join('.');
  }
  const n = Number(s);
  if (!Number.isFinite(n)) return { error: true };
  return { amount: round2(negative ? -n : n), ...(currency && { currency }) };
}

export const round2 = (n: number) => Math.round((n + Number.EPSILON * Math.sign(n)) * 100) / 100;

// Sí / no

const YES = new Set(['si', 's', 'x', 'xx', 'yes', 'y', 'ok', '1', 'true', 'verdadero', 'v', 'bautizado', 'bautizada', 'realizado']);
const NO = new Set(['no', 'n', '0', 'false', 'falso', 'f', 'no bautizado', 'no bautizada', 'pendiente', 'aun no', 'todavia no']);

export function readYesNo(v: Cell | undefined): boolean | null {
  if (typeof v === 'boolean') return v;
  if (v === null || v === undefined) return null;
  if (typeof v === 'string' && /^\s*[✓✔☑●•✅]/u.test(v)) return true;
  if (typeof v === 'string' && /^\s*[✗✘❌]/u.test(v)) return false;
  const n = norm(v);
  if (YES.has(n)) return true;
  if (NO.has(n)) return false;
  return null;
}

/** Marca de pertenencia (una X en la columna de un ministerio). */
export const isMark = (v: Cell | undefined) => readYesNo(v) === true;

// Personas

const PARTICLES = new Set(['de', 'del', 'la', 'las', 'los', 'y', 'e', 'da', 'das', 'do', 'dos', 'di', 'van', 'von', 'san', 'santa']);
const TITLES = /^(?:hno|hna|hnos|hermano|hermana|pr|pra|ptr|pastor|pastora|sr|sra|srta|don|doña|dr|dra|lic|ing|prof|diac|diácono|diacono|anciano|rev|fam)\.?\s+/i;

/** Nombres de pila frecuentes: solo sirven para deducir si una lista va "Nombre Apellido" o al revés. */
const FIRST_NAMES = new Set(
  (
    'aaron abel abigail abraham ada adan adela adolfo adrian adriana agustin agustina aida alan alba alberto aldo alejandra alejandro alexander alexis alfonso alfredo alicia alma alvaro amalia amanda amelia americo ana anabel analia anahi andrea andres angel angela angeles angelica anibal anita antonela antonella antonia antonio araceli ariel armando arturo aurora axel barbara bautista beatriz belen benicio benita benito benjamin bernarda bernardo betty blanca brenda bruno camila camilo candela carina carla carlos carmen carolina catalina cecilia celeste celia celina cesar clara claudia claudio constanza cristian cristina cristobal dahiana daiana damian daniel daniela dante dario david debora delfina delia denis denise diana diego dina dolores domingo dora edgar edgardo edith eduardo efrain elba elena eli elias elisa elisabet elisabeth elizabeth eloisa elsa elvira ema emanuel emilia emiliano emilio emma enrique enzo eric erica erika ernesto esteban estefania estela ester esther eugenia eugenio eva evangelina evelyn ezequiel fabian fabiana fabiola fabricio facundo fatima federico felipe felix fernanda fernando flavia flavio flor florencia franca francisca francisco franco gabriel gabriela gaston gerardo german gisela gladys gloria gonzalo graciela gregorio griselda guadalupe guido guillermina guillermo gustavo hector helena hernan hilda horacio hugo ignacia ignacio ilda ines irene iris irma isaac isabel isaias ismael israel ivan ivana jacinto jacqueline jaime javier jazmin jeremias jesica jessica jesus joaquin joel johana jonas jonatan jonathan jorge josefa josefina jose joshua josue juan juana judith julia julian juliana julieta julio justina karen karina karla katherine kevin laura lautaro leandro leila leonardo leonel leonor leticia lidia lila liliana lina lorena lorenzo lourdes lucas lucia luciana luciano lucio lucrecia luis luisa luisina luz mabel macarena magali magdalena maia maite malena manuel manuela marcela marcelo marcos margarita maria mariana mariano maricel mariela marilina marina mario marisa marisol marta martha martin martina mateo matias maura mauricio mauro maximiliano maximo maya melani melania melina melisa mercedes mia micaela miguel milagros milena miriam mirian mirta moises monica morena nadia nahuel nancy natalia nazarena nelida nelly nelson nestor nicolas nicole nilda noelia noemi nora norberto norma octavio ofelia olga omar oriana oscar osvaldo pablo pamela paola patricia patricio paula paulina paulo pedro pilar priscila priscilla rafael ramiro ramon ramona raquel raul rebeca renata rene ricardo rita roberto rocio rodolfo rodrigo rogelio rolando romina roman roque rosa rosalia rosana rosario roxana ruben ruth sabrina salvador samanta samuel sandra santiago sara sarai saul sebastian selena sergio silvana silvia silvina simon sofia sol soledad sonia stella susana tamara tatiana teresa thiago tomas ulises uriel valentin valentina valeria vanesa vanessa veronica vicente victor victoria vilma violeta virginia viviana walter wanda william ximena yamila yanina yesica yolanda zoe zulema'
  ).split(' '),
);

export const isFirstName = (word: string) => FIRST_NAMES.has(norm(word));

/** "PÉREZ DE LA CRUZ" → "Pérez de la Cruz". Lo que ya combina mayúsculas y minúsculas se respeta. */
export function titleCase(text: string): string {
  const t = text.replace(/\s+/g, ' ').trim();
  if (t !== t.toUpperCase() && t !== t.toLowerCase()) return t;
  return t
    .toLowerCase()
    .split(' ')
    .map((w, i) => (i > 0 && PARTICLES.has(w) ? w : w.replace(/(^|[-'’])(\p{L})/gu, (_, sep: string, l: string) => sep + l.toUpperCase())))
    .join(' ');
}

export function cleanName(text: string): string {
  let t = text
    .replace(/\([^)]*\)/g, ' ')
    .replace(/^[\s\d.)°º*•-]+/, '')
    .replace(/[*;:]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  for (let prev = ''; prev !== t; ) {
    prev = t;
    t = t.replace(TITLES, '');
  }
  return titleCase(t.replace(/[,.\s]+$/, ''));
}

export type NameOrder = 'first' | 'last';

/** Cómo están escritos los nombres completos de una columna: por el encabezado o los nombres de pila conocidos. */
export function nameOrderOf(values: string[], header = ''): NameOrder {
  const h = norm(header);
  const a = h.search(/\bapellidos?\b/);
  const n = h.search(/\bnombres?\b/);
  if (a >= 0 && n >= 0) return a < n ? 'last' : 'first';
  let first = 0;
  let last = 0;
  for (const v of values) {
    if (v.includes(',')) continue;
    const words = cleanName(v).split(' ');
    if (words.length < 2) continue;
    const start = isFirstName(words[0]);
    const end = isFirstName(words[words.length - 1]);
    if (start && !end) first++;
    else if (end && !start) last++;
  }
  return last > first ? 'last' : 'first';
}

export function splitName(text: string, order: NameOrder): { firstName: string; lastName: string } {
  const t = cleanName(text);
  const comma = t
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  if (comma.length >= 2) return { lastName: titleCase(comma[0]), firstName: titleCase(comma.slice(1).join(' ')) };

  // Las partículas viajan con la palabra que sigue: "de la Cruz" es una sola unidad.
  const units: string[] = [];
  let pending = '';
  for (const w of t.split(' ').filter(Boolean)) {
    pending = pending ? `${pending} ${w}` : w;
    if (PARTICLES.has(w.toLowerCase())) continue;
    units.push(pending);
    pending = '';
  }
  if (pending) units.push(pending);
  // "María de los Ángeles Pérez": la partícula une nombres si lo que sigue es un nombre de pila.
  for (let i = 1; i < units.length - 1; i++) {
    const words = units[i].split(' ');
    if (words.length > 1 && isFirstName(words[words.length - 1])) {
      units.splice(i - 1, 2, `${units[i - 1]} ${units[i]}`);
      break;
    }
  }
  const n = units.length;
  if (n <= 1) return { firstName: units[0] ?? '', lastName: '' };
  let cut = n === 2 ? 1 : 2;
  if (order === 'first') {
    if (n === 3) cut = isFirstName(units[1]) ? 2 : 1;
    else if (n > 3) cut = n - 2;
  } else if (n === 3) cut = isFirstName(units[1]) ? 1 : 2;
  const a = units.slice(0, cut).join(' ');
  const b = units.slice(cut).join(' ');
  return order === 'first' ? { firstName: a, lastName: b } : { firstName: b, lastName: a };
}

/** "Juan y María Pérez" → dos personas. Solo si ambos lados empiezan con un nombre de pila conocido. */
export function splitCouple(text: string): [string, string] | null {
  const t = cleanName(text);
  if (t.includes(',')) return null;
  const m = /^(.+?)\s+(?:y|e|&)\s+(.+)$/i.exec(t);
  if (!m) return null;
  const left = m[1].split(' ');
  const right = m[2].split(' ');
  if (!isFirstName(left[0]) || !isFirstName(right[0]) || right.length < 2) return null;
  if (!left.every(isFirstName)) return [m[1], m[2]];
  // El primero toma el apellido del segundo.
  return [`${m[1]} ${right.slice(right.length > 2 && isFirstName(right[1]) ? 2 : 1).join(' ')}`, m[2]];
}

/** Palabras del nombre, ordenadas: "Pérez, Juan" y "juan perez" son la misma persona. */
export const nameTokens = (text: string) =>
  norm(text)
    .split(' ')
    .filter((w) => w && !PARTICLES.has(w))
    .sort();

export const nameKey = (text: string) => nameTokens(text).join(' ');

/** Los últimos dígitos identifican el teléfono con o sin prefijo de país. */
export const phoneKey = (v: string) => {
  const d = v.replace(/\D/g, '');
  return d.length >= 7 ? d.slice(-8) : '';
};

export const docKey = (v: string) =>
  norm(v)
    .replace(/[^a-z0-9]/g, '')
    .replace(/^(dni|rut|ci|cc|doc)/, '');

export const EMAIL = /^[^\s@,;<>]+@[^\s@,;<>]+\.[a-z]{2,}$/i;

export const splitList = (v: string) =>
  v
    .split(/[,;/|\n+]|\s-\s/)
    .map((x) => x.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

/** Raíz aproximada, para igualar singular/plural y género: "diezmos" y "diezmo", "visita" y "visitas". */
export const stem = (text: string) =>
  norm(text)
    .split(' ')
    .map((w) => (w.length > 4 ? w.replace(/(os|as|es|o|a|e|s)$/, '') : w))
    .join(' ');
