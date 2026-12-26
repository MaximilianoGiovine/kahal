/** Búsqueda de canciones por título, autor o letra. Funciones puras, sin base de datos. */

const HEADING_RE = /^(intro|verso|pre-?coro|coro|puente|interludio|final|tag)\s*(\d+)?\s*:?\s*$/i;

/** Líneas con letra: sin acordes (`Su[C]blime` → `Sublime`) ni encabezados de parte. */
export function lyricLines(text: string) {
  return text
    .split('\n')
    .map((raw) => raw.replace(/\[[^\]]*\]/g, '').replace(/\s+/g, ' ').trim())
    .filter((line) => line && !HEADING_RE.test(line));
}

/** Minúsculas, sin tildes ni signos: "¡Corazón, canta!" y "corazon canta" son iguales. */
export function searchable(value: string) {
  return value
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Línea de la letra que mejor coincide con lo buscado, para mostrar por qué aparece la canción. `null` si ninguna. */
export function matchingLine(text: string, query: string): string | null {
  const term = searchable(query);
  if (!term) return null;
  const words = term.split(' ');
  let best: string | null = null;
  let bestScore = 0;
  for (const line of lyricLines(text)) {
    const clean = searchable(line);
    if (clean.includes(term)) return line.slice(0, 120);
    const score = words.filter((w) => clean.includes(w)).length;
    if (score > bestScore) [best, bestScore] = [line.slice(0, 120), score];
  }
  return best;
}

/**
 * Canciones que contienen todas las palabras buscadas, en cualquier orden. Primero las que coinciden al comienzo
 * del título, después en el título, en título y autor y, por último, en la letra. Dentro de cada grupo se conserva el orden recibido.
 */
export function searchSongs<T extends { title: string; author: string | null; text: string }>(songs: T[], query: string): T[] {
  const term = searchable(query);
  // Solo signos no es una búsqueda con resultados; vacío, sí: toda la biblioteca.
  if (!term) return query.trim() ? [] : songs;
  const words = term.split(' ');
  const rank = (song: T) => {
    const title = searchable(song.title);
    if (title.startsWith(term)) return 0;
    if (words.every((w) => title.includes(w))) return 1;
    const heading = `${title} ${searchable(song.author ?? '')}`;
    if (words.every((w) => heading.includes(w))) return 2;
    const lyrics = searchable(lyricLines(song.text).join(' '));
    if (lyrics.includes(term)) return 3;
    const all = `${heading} ${lyrics}`;
    return words.every((w) => all.includes(w)) ? 4 : -1;
  };
  return songs
    .map((song) => ({ song, rank: rank(song) }))
    .filter((r) => r.rank >= 0)
    .sort((a, b) => a.rank - b.rank)
    .map((r) => r.song);
}
