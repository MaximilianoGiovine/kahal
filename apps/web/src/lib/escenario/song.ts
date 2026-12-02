/**
 * Formato de canción de Escenario: letra y acordes en un solo texto.
 * Las partes no se guardan: se derivan al leer con `parseSong`.
 * Funciones puras, sin dependencias, para usarlas en la web, en la vista de músicos y en las pruebas.
 */

export const KEYS = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'] as const;
export type Key = (typeof KEYS)[number];

export type SectionType = 'intro' | 'verse' | 'chorus' | 'bridge' | 'outro';

export interface Section {
  /** Etiqueta para mostrar: "Verso 2", "Coro", "Pre-coro". */
  label: string;
  type: SectionType;
  /** Abreviatura para los chips: "V2", "C", "PC". */
  ab: string;
  /** Líneas tal como se escribieron, con los acordes entre corchetes. */
  lines: string[];
  /** Posición en la lista de partes. */
  i: number;
}

export const HEADING_RE = /^(intro|verso|pre-?coro|coro|puente|interludio|final|tag)\s*(\d+)?\s*:?\s*$/i;

/** Nombre normalizado, tipo y abreviatura de cada encabezado. */
const HEADINGS: Record<string, { name: string; type: SectionType; ab: string }> = {
  intro: { name: 'Intro', type: 'intro', ab: 'In' },
  verso: { name: 'Verso', type: 'verse', ab: 'V' },
  precoro: { name: 'Pre-coro', type: 'verse', ab: 'PC' },
  coro: { name: 'Coro', type: 'chorus', ab: 'C' },
  puente: { name: 'Puente', type: 'bridge', ab: 'P' },
  interludio: { name: 'Interludio', type: 'bridge', ab: 'I' },
  final: { name: 'Final', type: 'outro', ab: 'F' },
  tag: { name: 'Tag', type: 'outro', ab: 'T' },
};

/** Lee un encabezado de parte ("Coro", "verso 2:", "Precoro"). `null` si la línea no lo es. */
export function parseHeading(line: string) {
  const m = HEADING_RE.exec(line.trim());
  if (!m) return null;
  const def = HEADINGS[m[1].toLowerCase().replace('-', '')];
  const n = m[2] ? String(Number(m[2])) : '';
  return { label: n ? `${def.name} ${n}` : def.name, type: def.type, ab: def.ab + n };
}

/**
 * Divide el texto en partes.
 * 1. Las partes se separan con una o más líneas en blanco.
 * 2. La primera línea puede ser un encabezado (`Coro`, `Verso 2:`).
 * 3. Un encabezado sin contenido repite la última parte con esa etiqueta; si no existe, se ignora.
 * 4. Un bloque sin encabezado se llama `Verso n`, con n correlativo entre los bloques sin encabezado.
 */
export function parseSong(text: string): Section[] {
  const blocks: string[][] = [];
  let current: string[] = [];
  for (const raw of (text ?? '').replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.replace(/\s+$/, '');
    if (!line.trim()) {
      if (current.length) blocks.push(current);
      current = [];
    } else current.push(line);
  }
  if (current.length) blocks.push(current);

  const sections: Section[] = [];
  const defined = new Map<string, Section>();
  let unheaded = 0;
  for (const block of blocks) {
    const heading = parseHeading(block[0]);
    if (heading) {
      const lines = block.slice(1);
      if (!lines.length) {
        const previous = defined.get(heading.label.toLowerCase());
        if (previous) sections.push({ ...previous, lines: [...previous.lines], i: sections.length });
        continue;
      }
      const section: Section = { ...heading, lines, i: sections.length };
      defined.set(heading.label.toLowerCase(), section);
      sections.push(section);
    } else {
      unheaded += 1;
      const section: Section = { label: `Verso ${unheaded}`, type: 'verse', ab: `V${unheaded}`, lines: block, i: sections.length };
      defined.set(section.label.toLowerCase(), section);
      sections.push(section);
    }
  }
  return sections;
}

/** Resumen de las partes: "In · V1 · C · V2 · C". */
export const partsSummary = (sections: Section[]) => sections.map((s) => s.ab).join(' · ');

/** Línea sin acordes, para proyectar: quita `[...]` y colapsa espacios. */
export const plain = (line: string) => line.replace(/\[[^\]]*\]/g, '').replace(/\s+/g, ' ').trim();

/** Líneas que ve la congregación: sin acordes y sin las que quedan vacías (las de solo acordes). */
export const projectedLines = (section: Section) => section.lines.map(plain).filter(Boolean);

export const EMPTY_SONG_ERROR = 'Escribe al menos una parte con letra antes de guardar.';

export const FORMAT_HELP =
  'Separa las partes con una línea en blanco. Empieza cada parte con su nombre (Intro, Verso 1, Pre-coro, Coro, Puente, Interludio, Final o Tag). Escribe solo el nombre para repetir una parte. Los acordes van entre corchetes antes de la sílaba: [G]Cuando la [D]noche.';

/** Texto de "Insertar ejemplo de formato". Letra original de ejemplo. */
export const EXAMPLE_TEXT = `Intro
[G] [D] [Em] [C]

Verso 1
[G]Cuando la noche [D]se hace larga
[Em]tu luz me guía [C]hasta el amanecer
[G]Cuando mis fuerzas [D]ya no alcanzan
[Em]tu mano firme [C]me sostiene otra vez

Coro
[C]Fiel eres, [G]Señor
[D]tu amor no [Em]cambiará
[C]Fiel eres, [G]Señor
[D]por siempre te [G]alabaré

Verso 2
[G]En la tormenta [D]tú eres calma
[Em]en el desierto [C]agua de vida
[G]Aunque no entienda [D]cada paso
[Em]tú vas delante [C]y abres camino

Coro`;
