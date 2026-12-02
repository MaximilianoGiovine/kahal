/**
 * Acordes: transposición, números (Nashville) y división de una línea en columnas acorde/texto.
 * Funciones puras.
 */
import type { Key } from './song';

export const CHORD_RE = /^([A-G][#b]?)([^/]*)(?:\/([A-G][#b]?))?$/;

const SHARPS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLATS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
/** Tonos de la lista de Escenario, por semitono desde C. */
const KEY_NAMES: Key[] = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
/** Tonos que se escriben con bemoles. */
const FLAT_KEYS = ['F', 'Bb', 'Eb', 'Ab', 'Db', 'Gb'];
const DEGREES = ['1', 'b2', '2', 'b3', '3', '4', 'b5', '5', 'b6', '6', 'b7', '7'];

export const MIN_SHIFT = -6;
export const MAX_SHIFT = 6;

/** Semitono (0 a 11) de una nota: C=0, C#=Db=1… `-1` si no es una nota. */
export function noteIndex(note: string) {
  const i = SHARPS.indexOf(note);
  return i >= 0 ? i : FLATS.indexOf(note);
}

const mod12 = (n: number) => ((n % 12) + 12) % 12;

/** Tono resultante de transponer `key` en `semis` semitonos. */
export function transposeKey(key: Key, semis: number): Key {
  const i = noteIndex(key);
  return i < 0 ? key : KEY_NAMES[mod12(i + semis)];
}

export const usesFlats = (key: string) => FLAT_KEYS.includes(key);

function shiftNote(note: string, semis: number, flats: boolean) {
  const i = noteIndex(note);
  if (i < 0) return note;
  return (flats ? FLATS : SHARPS)[mod12(i + semis)];
}

/**
 * Transpone un acorde. Usa bemoles si el tono destino se escribe con bemoles; si no, sostenidos.
 * El bajo se transpone igual. Un acorde que no cumple el formato se devuelve tal cual.
 */
export function shiftChord(chord: string, semis: number, targetKey: string): string {
  if (!semis) return chord;
  const m = CHORD_RE.exec(chord);
  if (!m) return chord;
  const flats = usesFlats(targetKey);
  return shiftNote(m[1], semis, flats) + m[2] + (m[3] ? `/${shiftNote(m[3], semis, flats)}` : '');
}

/** Acorde en números (Nashville) respecto del tono: Em en G → "6m", D/F# en G → "5/7". */
export function nash(chord: string, key: string): string {
  const m = CHORD_RE.exec(chord);
  const k = noteIndex(key);
  if (!m || k < 0) return chord;
  const degree = (note: string) => DEGREES[mod12(noteIndex(note) - k)];
  return degree(m[1]) + m[2] + (m[3] ? `/${degree(m[3])}` : '');
}

export interface Segment {
  chord: string;
  text: string;
}

/** Divide una línea en segmentos `acorde` + `texto`: "[G]Cuando la [D]noche" → G/"Cuando la ", D/"noche". */
export function parseLine(line: string): Segment[] {
  const segments: Segment[] = [];
  const re = /\[([^\]]*)\]/g;
  let last = 0;
  let chord = '';
  let m: RegExpExecArray | null;
  while ((m = re.exec(line))) {
    const text = line.slice(last, m.index);
    if (text || chord || segments.length) segments.push({ chord, text });
    chord = m[1].trim();
    last = m.index + m[0].length;
  }
  segments.push({ chord, text: line.slice(last) });
  // Sin acordes: un solo segmento solo con texto.
  return segments.filter((s, i) => s.chord || s.text || i === segments.length - 1);
}

export const hasChords = (line: string) => /\[[^\]]+\]/.test(line);

export type ChordView = 'chords' | 'numbers' | 'lyrics';

/** Acorde tal como se muestra según la vista y la transposición del músico. */
export function displayChord(chord: string, view: ChordView, songKey: Key, semis: number) {
  if (!chord || view === 'lyrics') return '';
  if (view === 'numbers') return nash(chord, songKey);
  return shiftChord(chord, semis, transposeKey(songKey, semis));
}
