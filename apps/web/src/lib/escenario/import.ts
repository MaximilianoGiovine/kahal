/**
 * Importación de canciones: interpreta letras con acordes en los formatos más comunes y las convierte
 * al formato de Escenario (`[G]letra`, partes separadas por una línea en blanco y encabezados en castellano).
 *
 * Formatos que entiende:
 * - ChordPro (.cho, .chordpro, .crd, .pro): directivas `{title}`, `{key}`, `{soc}`, `{comment: Coro}`…
 * - OpenSong (XML con `<lyrics>`) y OpenLyrics (XML con `<verse name="v1">`).
 * - Texto con los acordes en la línea de arriba de la letra (cancioneros, sitios de acordes, Word, PDF).
 * - Letra sola, con o sin nombres de partes, en castellano, inglés o portugués.
 * - Cifrado latino (Do, Re, Mi…) además del americano (C, D, E…).
 *
 * Funciones puras: sin DOM, para usarlas en la web y en las pruebas.
 */
import type { Key } from './song';

export interface ImportedSong {
  title: string;
  author: string;
  key: Key;
  /** El tono vino del archivo. Si no, se dedujo de los acordes. */
  keyFound: boolean;
  text: string;
  /** Formato que se reconoció, para mostrarlo en la vista previa. */
  format: ImportFormat;
}

export type ImportFormat = 'chordpro' | 'opensong' | 'openlyrics' | 'chords-over-lyrics' | 'lyrics';

export const FORMAT_LABEL: Record<ImportFormat, string> = {
  chordpro: 'ChordPro',
  opensong: 'OpenSong',
  openlyrics: 'OpenLyrics',
  'chords-over-lyrics': 'Acordes sobre la letra',
  lyrics: 'Solo letra',
};

/** Extensiones de texto que se leen en el navegador. Word y PDF pasan por el servidor. */
export const TEXT_EXTENSIONS = ['txt', 'cho', 'chordpro', 'chopro', 'crd', 'pro', 'xml', 'song', 'onsong', 'md'];
export const SERVER_EXTENSIONS = ['docx', 'pdf'];

// Acordes

const KEY_NAMES: Key[] = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const NOTES: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const LATIN: Record<string, string> = { do: 'C', re: 'D', mi: 'E', fa: 'F', sol: 'G', la: 'A', si: 'B' };

/** Sufijos de acorde admitidos al reconocer una línea de acordes (no al leer ChordPro, que ya marca los acordes). */
const SUFFIX = String.raw`(?:maj|min|m|M|dim|aug|sus|add|º|°|ø|Δ|\+|-|\d|\(|\)|#|b|\/(?![A-G]))*`;
const AMERICAN_RE = new RegExp(String.raw`^([A-G])([#b♯♭]?)(${SUFFIX})(?:\/([A-G])([#b♯♭]?))?$`);
/** Cifrado latino con la nota en mayúscula (Do, DO, Rem): así "mi", "si" o "la" de la letra no se leen como acordes. */
const LATIN_NOTE = '(?:Do|DO|Re|RE|Mi|MI|Fa|FA|Sol|SOL|La|LA|Si|SI)';
const LATIN_RE = new RegExp(String.raw`^(${LATIN_NOTE})([#b♯♭]?)(${SUFFIX})(?:\/(${LATIN_NOTE})([#b♯♭]?))?$`);

const accidental = (a: string) => (a === '♯' ? '#' : a === '♭' ? 'b' : a);

/** Normaliza un acorde escrito en una línea de acordes. `null` si no es un acorde. */
export function toChord(token: string, latin = false): string | null {
  const t = token.replace(/^\((.+)\)$/, '$1');
  const m = (latin ? LATIN_RE : AMERICAN_RE).exec(t);
  if (!m) return null;
  const note = (n: string) => (latin ? LATIN[n.toLowerCase()] : n);
  // "-" como menor (C-) se lee como "m"; "M" sola como mayor séptima se deja igual.
  const suffix = m[3].replace(/^-(?=\d|$)/, 'm');
  return note(m[1]) + accidental(m[2]) + suffix + (m[4] ? `/${note(m[4])}${accidental(m[5] ?? '')}` : '');
}

/** Símbolos que pueden acompañar a los acordes en su línea: compases, repeticiones, guiones. */
const FILLER_RE = /^(\||\|\||\/|-+|–|—|\.+|…|%|x\d+|\(x\d+\)|\d+x|\(\d+x\)|:\|\|?|\|\|?:|\(|\))$/i;

interface ChordToken {
  col: number;
  chord: string;
}

/** Tokens de acorde de una línea con su columna. `null` si la línea no es solo de acordes. */
function chordTokens(line: string, latin: boolean): ChordToken[] | null {
  const tokens: ChordToken[] = [];
  const re = /\S+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line))) {
    const chord = toChord(m[0], latin);
    if (chord) tokens.push({ col: m.index, chord });
    else if (!FILLER_RE.test(m[0])) return null;
  }
  return tokens.length ? tokens : null;
}

/** "La la la" o "Oh oh" no son acordes en cifrado latino. */
const looksLikeSinging = (line: string) => /^(\s*(la|lo|oh|uh|na)\s*)+$/i.test(line);

/**
 * El texto usa cifrado latino: dos o más renglones de acordes latinos, o uno que es claramente de acordes
 * (dos o más acordes, o uno con alteración, sufijo o en mayúsculas: "SOL", "Rem"). Una palabra suelta como "Si" no alcanza.
 */
function usesLatin(lines: string[]) {
  const candidates = lines.filter((l) => chordTokens(l, true) && !looksLikeSinging(l));
  const clearlyChords = (l: string) => {
    const words = l.trim().split(/\s+/).filter((w) => !FILLER_RE.test(w));
    return words.length >= 2 || words.some((w) => !/^(Do|Re|Mi|Fa|Sol|La|Si)$/.test(w));
  };
  return candidates.length >= 2 || candidates.some(clearlyChords);
}

// Partes

const SECTION_WORDS: [RegExp, string][] = [
  [/^(intro|introducci[oó]n|entrada)$/i, 'Intro'],
  [/^(pre-?\s?coro|pre-?\s?chorus|pre-?\s?estribillo|pr[eé]-?\s?refr[aã]o|channel|climb|lift|pc)$/i, 'Pre-coro'],
  [/^(coro|chorus|estribillo|refr[aá]n|refr[aã]o|refrain|ch)$/i, 'Coro'],
  [/^(verso|verse|estrofa|estrof|vers[ií]culo|v)$/i, 'Verso'],
  [/^(puente|bridge|ponte|br)$/i, 'Puente'],
  [/^(interludio|interlude|instrumental|solo|interl[uú]dio|inter)$/i, 'Interludio'],
  [/^(final|outro|ending|fin|coda|cierre|termina[cç][aã]o)$/i, 'Final'],
  [/^(tag|vamp)$/i, 'Tag'],
];

const ROMAN: Record<string, number> = { i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6 };

/** Nombre de parte de Escenario para una palabra en cualquier idioma ("Chorus" → "Coro"). */
function sectionName(word: string) {
  return SECTION_WORDS.find(([re]) => re.test(word))?.[1] ?? null;
}

/** Segunda palabra admitida después del nombre: "Coro final", "Interludio instrumental". */
const SECOND_WORDS = ['final', 'instrumental', 'musical', 'inicial', 'principal'];

export interface SectionLine {
  heading: string;
  /** Lo que sigue al nombre en la misma línea. */
  rest: string;
  /** `chords`: acordes de la parte ("Intro: G D Em C"). `lyric`: primera línea de letra ("Coro: Fiel eres"). */
  restKind: 'chords' | 'lyric' | '';
}

/**
 * Reconoce una línea que nombra una parte: "[Chorus]", "CORO:", "Verse 2", "(Estribillo x2)", "Intro: G D Em C", "V1".
 * Devuelve el encabezado de Escenario y lo que sigue en la línea.
 */
export function parseSectionLine(line: string): SectionLine | null {
  const t = line.trim();
  if (!t || t.length > 80) return null;
  // Abreviaturas con número: V1, C2, PC, P1 (no "C" ni "P" solas: podrían ser acordes).
  const ab = /^[[(]?(v|c|pc|p|b)(\d+)[\])]?:?$/i.exec(t) ?? /^[[(]?(pc)()[\])]?:?$/i.exec(t);
  if (ab) {
    const map: Record<string, string> = { v: 'Verso', c: 'Coro', pc: 'Pre-coro', p: 'Puente', b: 'Puente' };
    return { heading: `${map[ab[1].toLowerCase()]}${ab[2] ? ` ${Number(ab[2])}` : ''}`, rest: '', restKind: '' };
  }

  // Separador explícito: "[Coro] …", "(Coro) …" o "Coro: …".
  let label = t;
  let rest = '';
  let marked = false;
  const sep = /^[[({]([^\])}]+)[\])}]\s*:?\s*(.*)$/.exec(t) ?? /^([^:]{1,40}):\s*(.*)$/.exec(t);
  if (sep) {
    label = sep[1];
    rest = sep[2].trim();
    marked = true;
  }
  label = label
    .replace(/\(?\s*(x\s?\d+|\d+\s?x|\d+\s?veces)\s*\)?/gi, ' ')
    .replace(/^[*#\s]+|[*#\s.]+$/g, '')
    .replace(/^(repetir|repite|repeat|rpt\.?)\s+/i, '')
    .trim();
  const words = label.split(/\s+/).flatMap((w) => {
    const glued = /^([a-zA-ZÀ-ÿ-]+?)(\d+)$/.exec(w);
    return glued ? [glued[1], glued[2]] : [w];
  });
  if (!words[0]) return null;

  let name = words.length > 1 ? sectionName(`${words[0]} ${words[1]}`) : null;
  let used = name ? 2 : 1;
  name ??= sectionName(words[0]);
  if (!name) return null;
  let num = '';
  const next = words[used]?.toLowerCase();
  if (next && /^\d+$/.test(next)) {
    num = String(Number(next));
    used += 1;
  } else if (next && ROMAN[next]) {
    num = String(ROMAN[next]);
    used += 1;
  }
  if (words[used] && SECOND_WORDS.includes(words[used].toLowerCase())) used += 1;
  const leftover = words.slice(used).join(' ');
  if (leftover) {
    // Sin separador, lo que sigue puede ser acordes ("Intro G D Em C"); con separador, el nombre debe ir solo.
    if (marked) return null;
    rest = leftover;
  }
  // "V" sola o "Ch" sola solo valen entre corchetes o con dos puntos, para no confundir con letra.
  if (words[0].length <= 2 && !num && !marked) return null;

  let restKind: SectionLine['restKind'] = '';
  if (rest) {
    if (chordTokens(rest, false) || chordTokens(rest, true)) restKind = 'chords';
    // Letra en la misma línea solo con dos puntos ("Coro: Fiel eres"). Sin separador es una frase de letra.
    else if (marked && /:/.test(t)) restKind = 'lyric';
    else return null;
  }
  return { heading: num ? `${name} ${num}` : name, rest, restKind };
}

// Metadatos sueltos en el texto

const META_RE = /^\s*(?:capo\s*\d+\s*$|(t[ií]tulo|title|tono|tonalidad|key|clave|capo|cejilla|tempo|bpm|comp[aá]s|time|afinaci[oó]n|tuning|artista|artist|autor|author|int[eé]rprete|letra y m[uú]sica|ccli|copyright|©)\s*[:\-–]\s*(.*)$)/i;

const TAB_RE = /^\s*[eBGDAEbgdae]\s?[|:][-\d|hpbr/\\~x()<> .]{4,}$/;

// Utilidades

const expandTabs = (line: string) => line.replace(/\t/g, '    ');
const baseName = (filename?: string) =>
  (filename ?? '')
    .replace(/\.[^.]+$/, '')
    .replace(/[_]+/g, ' ')
    .trim();

function decodeEntities(s: string) {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

const xmlTag = (xml: string, tag: string) => {
  const m = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'i').exec(xml);
  return m ? decodeEntities(m[1]).trim() : '';
};

/** Lleva un tono escrito a la lista de Escenario. Los menores se pasan a su relativo mayor. */
export function normalizeKey(raw: string): Key | null {
  const t = raw.trim().replace(/\s+/g, '');
  const latin = /^(do|re|mi|fa|sol|la|si)/i.test(t);
  const m = (latin ? /^(do|re|mi|fa|sol|la|si)([#b♯♭]?)(m|min|menor|-)?/i : /^([A-G])([#b♯♭]?)(m(?!aj)|min|menor|-)?/).exec(t);
  if (!m) return null;
  const root = latin ? LATIN[m[1].toLowerCase()] : m[1];
  let semis = NOTES[root] + (accidental(m[2]) === '#' ? 1 : accidental(m[2]) === 'b' ? -1 : 0);
  if (m[3]) semis += 3;
  return KEY_NAMES[((semis % 12) + 12) % 12];
}

// Deducción del tono

const MAJOR_DEGREES = [0, 5, 7];
const MINOR_DEGREES = [2, 4, 9];

function chordRoot(chord: string) {
  const m = /^([A-G])([#b]?)(m(?!aj))?/.exec(chord);
  if (!m) return null;
  const semis = (NOTES[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0) + 12) % 12;
  return { semis, minor: !!m[3] };
}

/** Deduce el tono mayor que mejor explica los acordes, con preferencia por el primero y el último. */
export function guessKey(text: string): Key | null {
  const chords = [...text.matchAll(/\[([^\]]+)\]/g)].map((m) => chordRoot(m[1].trim())).filter((c) => !!c);
  if (!chords.length) return null;
  let best = { key: 0, score: -Infinity };
  for (let key = 0; key < 12; key++) {
    let score = 0;
    for (const c of chords) {
      const degree = (c.semis - key + 12) % 12;
      if ((MAJOR_DEGREES.includes(degree) && !c.minor) || (MINOR_DEGREES.includes(degree) && c.minor)) score += 2;
      else if (MAJOR_DEGREES.includes(degree) || MINOR_DEGREES.includes(degree)) score += 1;
      else score -= 1;
    }
    const first = chords[0];
    const last = chords[chords.length - 1];
    if (first.semis === key && !first.minor) score += 3;
    if (last.semis === key && !last.minor) score += 3;
    if (first.minor && (first.semis + 3) % 12 === key) score += 2;
    if (score > best.score) best = { key, score };
  }
  return KEY_NAMES[best.key];
}

// Detección de formato

const CHORDPRO_DIRECTIVE = /^\s*\{\s*(title|t|subtitle|st|artist|key|start_of_\w+|so[cvbt]|end_of_\w+|eo[cvbt]|comment|c|ci|cb|chorus|new_song|ns)\b/im;

export function detectFormat(text: string): ImportFormat {
  if (/<song[\s>]/i.test(text) && /<lyrics[\s>]/i.test(text)) return /openlyrics|<verse\s/i.test(text) ? 'openlyrics' : 'opensong';
  if (/<song[\s>]/i.test(text) && /<verse\s/i.test(text)) return 'openlyrics';
  if (CHORDPRO_DIRECTIVE.test(text)) return 'chordpro';
  // Acordes entre corchetes dentro de la letra: [G]Cuando… (ya es casi el formato de Escenario).
  const inline = text.match(/\[[A-G][#b]?[^\]\s]{0,8}\][^\s[]/g)?.length ?? 0;
  if (inline >= 2) return 'chordpro';
  const lines = text.split(/\r?\n/).map(expandTabs);
  const american = lines.some((l) => chordTokens(l, false));
  return american || usesLatin(lines) ? 'chords-over-lyrics' : 'lyrics';
}

// Conversión

interface Draft {
  title: string;
  author: string;
  key: string;
  lines: string[];
}

/** ChordPro: los acordes ya van entre corchetes; se traducen las directivas a encabezados. */
function fromChordPro(text: string): Draft[] {
  const songs: Draft[] = [];
  let song: Draft = { title: '', author: '', key: '', lines: [] };
  let inTab = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\s+$/, '');
    const d = /^\s*\{\s*([\w-]+)\s*(?:[:\s]\s*(.*?))?\s*\}\s*$/.exec(line);
    if (d) {
      const name = d[1].toLowerCase();
      const value = (d[2] ?? '').trim();
      if (name === 'new_song' || name === 'ns') {
        if (song.lines.some((l) => l.trim()) || song.title) songs.push(song);
        song = { title: '', author: '', key: '', lines: [] };
      } else if (name === 'title' || name === 't') song.title = value;
      else if (['subtitle', 'st', 'artist', 'composer', 'lyricist'].includes(name)) song.author ||= value;
      else if (name === 'key') song.key = value;
      else if (['start_of_tab', 'sot', 'start_of_grid', 'sog', 'start_of_abc', 'start_of_ly'].includes(name)) inTab = true;
      else if (['end_of_tab', 'eot', 'end_of_grid', 'eog', 'end_of_abc', 'end_of_ly'].includes(name)) inTab = false;
      else if (name.startsWith('start_of_') || ['soc', 'sov', 'sob'].includes(name)) {
        const kind = name === 'soc' ? 'chorus' : name === 'sov' ? 'verse' : name === 'sob' ? 'bridge' : name.slice(9);
        const heading = (value && parseSectionLine(value)?.heading) || sectionName(kind) || (kind === 'chorus' ? 'Coro' : kind === 'bridge' ? 'Puente' : 'Verso');
        song.lines.push('', heading);
      } else if (name.startsWith('end_of_') || ['eoc', 'eov', 'eob'].includes(name)) song.lines.push('');
      else if (name === 'chorus') song.lines.push('', value ? (parseSectionLine(value)?.heading ?? 'Coro') : 'Coro', '');
      else if (['comment', 'c', 'ci', 'cb', 'comment_italic', 'comment_box', 'highlight'].includes(name)) {
        const section = parseSectionLine(value);
        if (section) song.lines.push('', section.heading, ...(section.restKind === 'chords' ? [chordsOnly(section.rest)] : []));
      }
      // El resto de las directivas (capo, tempo, columnas, fuentes…) no cambia la letra.
      continue;
    }
    if (inTab || /^\s*#/.test(line)) continue;
    song.lines.push(line);
  }
  if (song.lines.some((l) => l.trim()) || song.title || !songs.length) songs.push(song);
  return songs;
}

/** Acordes sueltos ("G D Em C") como línea de Escenario: "[G] [D] [Em] [C]". */
function chordsOnly(rest: string) {
  const tokens = chordTokens(rest, false) ?? chordTokens(rest, true) ?? [];
  return tokens.map((t) => `[${t.chord}]`).join(' ');
}

/** OpenSong: `<lyrics>` con `[V1]`, líneas de acordes que empiezan con "." y de letra con " ". */
function fromOpenSong(xml: string): Draft {
  const lyrics = xmlTag(xml, 'lyrics');
  const lines: string[] = [];
  for (const raw of lyrics.split(/\r?\n/)) {
    const label = /^\[([^\]]+)\]\s*$/.exec(raw.trim());
    if (label) {
      const code = label[1].trim();
      const m = /^([A-Za-z]+)\s*(\d*)$/.exec(code);
      const map: Record<string, string> = { V: 'Verso', C: 'Coro', B: 'Puente', P: 'Pre-coro', I: 'Intro', T: 'Tag', E: 'Final', O: 'Final' };
      const name = m ? (map[m[1].toUpperCase()] ?? sectionName(m[1])) : sectionName(code);
      lines.push('', name ? `${name}${m?.[2] ? ` ${Number(m[2])}` : ''}` : code);
      continue;
    }
    if (raw.startsWith(';')) continue;
    if (raw.startsWith('.')) lines.push(` ${raw.slice(1)}`);
    else lines.push(raw.replace(/\|\|?/g, ' ').replace(/_/g, ''));
  }
  return { title: xmlTag(xml, 'title'), author: xmlTag(xml, 'author'), key: xmlTag(xml, 'key'), lines };
}

/** OpenLyrics: `<verse name="v1"><lines>texto<br/>…` con acordes `<chord name="G"/>` o `<chord root="G" structure="m"/>`. */
function fromOpenLyrics(xml: string): Draft {
  const title = xmlTag(xml, 'title');
  const author = xmlTag(xml, 'author');
  const key = /<key>([^<]+)<\/key>/i.exec(xml)?.[1] ?? '';
  const order = xmlTag(xml, 'verseOrder').split(/\s+/).filter(Boolean);
  const verses = new Map<string, string[]>();
  const names: string[] = [];
  for (const v of xml.matchAll(/<verse\b([^>]*)>([\s\S]*?)<\/verse>/gi)) {
    const name = /name="([^"]+)"/i.exec(v[1])?.[1] ?? `v${verses.size + 1}`;
    const body = [...v[2].matchAll(/<lines\b[^>]*>([\s\S]*?)<\/lines>/gi)].map((l) => l[1]).join('<br/>');
    const text = body
      .replace(/<chord\b([^>]*)\/>/gi, (_, attrs: string) => {
        const nameAttr = /name="([^"]+)"/.exec(attrs)?.[1];
        const root = /root="([^"]+)"/.exec(attrs)?.[1];
        const structure = /structure="([^"]+)"/.exec(attrs)?.[1] ?? '';
        const bass = /bass="([^"]+)"/.exec(attrs)?.[1];
        const chord = nameAttr ?? (root ? `${root}${structure}${bass ? `/${bass}` : ''}` : '');
        return chord ? `[${chord}]` : '';
      })
      .replace(/<chord\b[^>]*>([\s\S]*?)<\/chord>/gi, '$1')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, '');
    verses.set(name, decodeEntities(text).split('\n').map((l) => l.trim()));
    names.push(name);
  }
  const heading = (code: string) => {
    const m = /^([a-z]+)(\d*)/i.exec(code);
    const map: Record<string, string> = { v: 'Verso', c: 'Coro', b: 'Puente', p: 'Pre-coro', i: 'Intro', e: 'Final', o: 'Final' };
    const name = m ? map[m[1].toLowerCase()] : null;
    return name ? `${name}${m?.[2] ? ` ${Number(m[2])}` : ''}` : code;
  };
  const lines: string[] = [];
  const seen = new Set<string>();
  for (const code of order.length ? order : names) {
    const content = verses.get(code);
    if (!content) continue;
    lines.push('', heading(code));
    // Lo que ya salió se repite con el encabezado solo.
    if (!seen.has(code)) lines.push(...content);
    seen.add(code);
  }
  return { title, author, key, lines };
}

/**
 * Texto con los acordes en la línea de arriba: los une con la letra de abajo, por columna.
 * También limpia metadatos, tablaturas y nombres de partes.
 */
function fromPlain(text: string): Draft {
  const lines = text.split(/\r?\n/).map((l) => expandTabs(l).replace(/\s+$/, ''));
  // Cifrado: americano salvo que solo haya líneas de cifrado latino (y al menos dos, para no confundir "La" con letra).
  const american = lines.filter((l) => chordTokens(l, false)).length;
  const latin = !american && usesLatin(lines);
  const isChords = (l: string) => (latin ? !looksLikeSinging(l) && chordTokens(l, true) : chordTokens(l, false));

  const draft: Draft = { title: '', author: '', key: '', lines: [] };
  const out = draft.lines;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (TAB_RE.test(line)) continue;
    const meta = META_RE.exec(line);
    if (meta) {
      const field = (meta[1] ?? '').toLowerCase();
      const value = (meta[2] ?? '').trim();
      if (/^t[ií]tulo|title/.test(field)) draft.title ||= value;
      else if (/^(tono|tonalidad|key|clave)/.test(field)) draft.key ||= value;
      else if (/^(artista|artist|autor|author|int[eé]rprete)/.test(field)) draft.author ||= value;
      continue;
    }
    const section = parseSectionLine(line);
    if (section && !isChords(line)) {
      out.push('', section.heading);
      if (section.restKind === 'chords') out.push(chordsOnly(section.rest));
      else if (section.restKind === 'lyric') out.push(section.rest);
      continue;
    }
    const tokens = isChords(line);
    if (tokens) {
      const below = lines[i + 1];
      const lyricBelow = below !== undefined && below.trim() && !isChords(below) && !parseSectionLine(below) && !META_RE.test(below) && !TAB_RE.test(below);
      if (lyricBelow) {
        out.push(mergeChords(tokens, below));
        i += 1;
      } else out.push(tokens.map((t) => `[${t.chord}]`).join(' '));
      continue;
    }
    out.push(line.trim() ? line.replace(/^\s+/, '') : '');
  }
  return draft;
}

/** Inserta los acordes en la letra según su columna: "G    D" sobre "Cuando la noche" → "[G]Cuando[D] la noche". */
function mergeChords(tokens: ChordToken[], lyric: string) {
  const indent = Math.min(lyric.search(/\S/), ...tokens.map((t) => t.col));
  let text = lyric.slice(indent);
  const cols = tokens.map((t) => ({ ...t, col: t.col - indent }));
  const last = cols[cols.length - 1];
  if (text.length < last.col) text = text.padEnd(last.col, ' ');
  // Un acorde que cae en el espacio entre palabras se corre a la palabra siguiente: el acorde va antes de la sílaba.
  for (let k = 0; k < cols.length; k++) {
    const limit = k + 1 < cols.length ? cols[k + 1].col : text.length;
    let col = cols[k].col;
    while (col < limit && text[col] === ' ') col++;
    if (col < limit && col < text.length) cols[k].col = col;
  }
  for (let k = cols.length - 1; k >= 0; k--) {
    const { col, chord } = cols[k];
    text = `${text.slice(0, col)}[${chord}]${text.slice(col)}`;
  }
  return text.replace(/\s+$/, '');
}

/** Ordena el resultado: una línea en blanco entre partes, encabezados al inicio de su parte, sin líneas en blanco de más. */
function tidy(lines: string[]) {
  const out: string[] = [];
  for (const raw of lines) {
    const line = raw.replace(/\s+$/, '');
    if (!line.trim()) {
      if (out.length && out[out.length - 1] !== '') out.push('');
      continue;
    }
    out.push(line);
  }
  while (out[out.length - 1] === '') out.pop();
  while (out[0] === '') out.shift();
  // Un encabezado sin contenido debajo debe quedar como bloque propio: así repite la parte.
  return out.join('\n');
}

/** Si la primera línea parece el título (corta, sin acordes, seguida de una línea en blanco), la toma. */
function takeTitle(draft: Draft) {
  if (draft.title) return;
  const first = draft.lines.findIndex((l) => l.trim());
  if (first < 0) return;
  const line = draft.lines[first].trim();
  const nextBlank = !draft.lines[first + 1]?.trim();
  const rest = draft.lines.slice(first + 1).some((l) => l.trim());
  if (nextBlank && rest && line.length <= 70 && !/\[/.test(line) && !parseSectionLine(line) && !/[.,;]$/.test(line)) {
    // "Título - Artista" o "Título (Artista)".
    const split = /^(.+?)\s+[-–—|]\s+(.+)$/.exec(line) ?? /^(.+?)\s*\((.+)\)$/.exec(line);
    draft.title = split ? split[1] : line;
    if (split && !draft.author) draft.author = split[2];
    draft.lines.splice(first, 1);
  }
}

/**
 * Interpreta el texto de un archivo o lo que se pegó y devuelve una o más canciones en el formato de Escenario.
 * `filename` da el título cuando el texto no lo trae.
 */
export function importSongs(input: string, filename?: string): ImportedSong[] {
  const text = (input ?? '').replace(/^﻿/, '').replace(/\r\n?/g, '\n').replace(/ /g, ' ');
  if (!text.trim()) return [];
  const format = detectFormat(text);
  let drafts: Draft[];
  if (format === 'opensong') drafts = [fromOpenSong(text)];
  else if (format === 'openlyrics') drafts = [fromOpenLyrics(text)];
  else if (format === 'chordpro') drafts = fromChordPro(text).map((d) => ({ ...fromPlain(d.lines.join('\n')), ...pickMeta(d) }));
  else drafts = [fromPlain(text)];

  return drafts
    .map((draft, index) => {
      if (format === 'opensong') draft = { ...draft, lines: fromPlain(draft.lines.join('\n')).lines };
      takeTitle(draft);
      const body = tidy(draft.lines);
      const parsedKey = draft.key ? normalizeKey(draft.key) : null;
      const key = parsedKey ?? guessKey(body) ?? 'C';
      const fallback = baseName(filename) || 'Canción importada';
      return {
        title: (draft.title || (drafts.length > 1 ? `${fallback} ${index + 1}` : fallback)).slice(0, 160),
        author: draft.author.slice(0, 160),
        key,
        keyFound: !!parsedKey,
        text: body,
        format,
      };
    })
    .filter((s) => s.text.trim());
}

/** En ChordPro, `fromPlain` puede encontrar metadatos sueltos además de las directivas; mandan las directivas. */
function pickMeta(d: Draft) {
  return { ...(d.title && { title: d.title }), ...(d.author && { author: d.author }), ...(d.key && { key: d.key }) };
}
