/**
 * Pruebas de las funciones puras de Escenario. Se corren con `npm test` (node --test, sin dependencias).
 */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { displayChord, nash, parseLine, shiftChord, transposeKey } from './chords.ts';
import { detectFormat, guessKey, importSongs, normalizeKey, parseSectionLine } from './import.ts';
import { canBlank, canPrev, clampState, followItem, INITIAL_STATE, liveReducer, nextLabel, projState, upNext, type LiveEvent, type LiveItem, type LiveState } from './live.ts';
import { LiveSync, type PublishBody, type Snapshot } from './sync.ts';
import { EXAMPLE_TEXT, parseSong, partsSummary, plain, projectedLines } from './song.ts';

describe('parseSong', () => {
  test('el ejemplo de formato produce In · V1 · C · V2 · C', () => {
    assert.equal(partsSummary(parseSong(EXAMPLE_TEXT)), 'In · V1 · C · V2 · C');
  });

  test('un Coro repetido después de Verso 2 crea otra entrada C con las mismas líneas', () => {
    const s = parseSong(EXAMPLE_TEXT);
    assert.equal(s[4].ab, 'C');
    assert.equal(s[4].label, 'Coro');
    assert.deepEqual(s[4].lines, s[2].lines);
    assert.equal(s[4].i, 4);
  });

  test('un Coro repetido sin definición previa se ignora', () => {
    const s = parseSong('Coro\n\nVerso 1\nHola');
    assert.equal(partsSummary(s), 'V1');
  });

  test('texto sin encabezados con dos estrofas produce V1 · V2', () => {
    const s = parseSong('Primera línea\nSegunda\n\nTercera\nCuarta');
    assert.equal(partsSummary(s), 'V1 · V2');
    assert.equal(s[1].label, 'Verso 2');
  });

  test('Pre-coro, Precoro y pre-coro 2 se normalizan', () => {
    const s = parseSong('Pre-coro\nuno\n\nPrecoro\ndos\n\npre-coro 2\ntres\n\nPRECORO:\ncuatro');
    assert.deepEqual(
      s.map((x) => x.label),
      ['Pre-coro', 'Pre-coro', 'Pre-coro 2', 'Pre-coro'],
    );
    assert.deepEqual(
      s.map((x) => x.ab),
      ['PC', 'PC', 'PC2', 'PC'],
    );
  });

  test('texto vacío produce lista vacía', () => {
    assert.deepEqual(parseSong(''), []);
    assert.deepEqual(parseSong('   \n\n  '), []);
  });

  test('tipos y abreviaturas', () => {
    const s = parseSong('Intro\nx\n\nPuente\nx\n\nInterludio\nx\n\nFinal\nx\n\nTag\nx\n\nCoro 2\nx');
    assert.deepEqual(
      s.map((x) => [x.type, x.ab]),
      [
        ['intro', 'In'],
        ['bridge', 'P'],
        ['bridge', 'I'],
        ['outro', 'F'],
        ['outro', 'T'],
        ['chorus', 'C2'],
      ],
    );
  });

  test('proyección: sin acordes, sin líneas vacías', () => {
    assert.equal(plain('[G]Cuando la  noche [D]se hace larga'), 'Cuando la noche se hace larga');
    const [intro] = parseSong(EXAMPLE_TEXT);
    assert.deepEqual(projectedLines(intro), []);
  });
});

describe('acordes', () => {
  test('transposición con sostenidos y bemoles según el tono destino', () => {
    assert.equal(shiftChord('G', 2, 'A'), 'A');
    assert.equal(shiftChord('C', 1, 'C#'), 'C#');
    assert.equal(shiftChord('G', 3, 'Bb'), 'Bb');
    assert.equal(shiftChord('D/F#', -2, 'F'), 'C/E');
    assert.equal(shiftChord('Em7', 1, 'Ab'), 'Fm7');
    assert.equal(shiftChord('A#m', 0, 'C'), 'A#m');
  });

  test('un acorde que no cumple el formato se muestra tal cual', () => {
    assert.equal(shiftChord('N.C.', 2, 'A'), 'N.C.');
    assert.equal(shiftChord('x2', 2, 'A'), 'x2');
  });

  test('transposeKey', () => {
    assert.equal(transposeKey('G', 2), 'A');
    assert.equal(transposeKey('C', -1), 'B');
    assert.equal(transposeKey('F', 1), 'F#');
    assert.equal(transposeKey('A', 1), 'Bb');
  });

  test('números (Nashville)', () => {
    assert.equal(nash('Em', 'G'), '6m');
    assert.equal(nash('D/F#', 'G'), '5/7');
    assert.equal(nash('C', 'G'), '4');
    assert.equal(nash('Bb', 'C'), 'b7');
    assert.equal(nash('F#m7b5', 'G'), '7m7b5');
  });

  test('displayChord: la vista números ignora la transposición', () => {
    assert.equal(displayChord('Em', 'numbers', 'G', 3), '6m');
    assert.equal(displayChord('Em', 'chords', 'G', 2), 'F#m');
    assert.equal(displayChord('Em', 'lyrics', 'G', 2), '');
  });

  test('parseLine divide en acorde + texto', () => {
    assert.deepEqual(parseLine('[G]Cuando la [D]noche'), [
      { chord: 'G', text: 'Cuando la ' },
      { chord: 'D', text: 'noche' },
    ]);
    assert.deepEqual(parseLine('Hola [Em]mundo'), [
      { chord: '', text: 'Hola ' },
      { chord: 'Em', text: 'mundo' },
    ]);
    assert.deepEqual(parseLine('sin acordes'), [{ chord: '', text: 'sin acordes' }]);
    assert.deepEqual(parseLine('[G] [D]'), [
      { chord: 'G', text: ' ' },
      { chord: 'D', text: '' },
    ]);
  });
});

describe('reducer en vivo', () => {
  const song = (id: string, text: string, hasTrack = false): LiveItem => ({ kind: 'song', id, title: id, sections: parseSong(text), hasTrack });
  const items: LiveItem[] = [song('Fiel eres', EXAMPLE_TEXT, true), song('Santo', 'Verso 1\nSanto\n\nCoro\nDigno'), { kind: 'video', id: 'Anuncios', title: 'Anuncios' }];
  const run = (events: LiveEvent[], s: LiveState = INITIAL_STATE) => events.reduce((acc, e) => liveReducer(items, acc, e), s);

  test('arranca en la intro: la congregación ve el logo', () => {
    assert.equal(projState(items, INITIAL_STATE).kind, 'logo');
    assert.deepEqual(nextLabel(items, INITIAL_STATE), { label: 'Siguiente: Verso 1', disabled: false });
    assert.equal(canPrev(items, INITIAL_STATE), false);
    assert.equal(canBlank(items, INITIAL_STATE), false);
  });

  test('NEXT avanza por las partes y salta al siguiente elemento', () => {
    let s = run([{ type: 'NEXT' }]);
    assert.equal(s.sectionIndex, 1);
    const p = projState(items, s);
    assert.equal(p.kind === 'lyrics' && p.section.label, 'Verso 1');
    s = run([{ type: 'NEXT' }, { type: 'NEXT' }, { type: 'NEXT' }], s);
    assert.equal(s.sectionIndex, 4);
    assert.deepEqual(nextLabel(items, s), { label: 'Siguiente: ♪ Santo', disabled: false });
    s = run([{ type: 'NEXT' }], s);
    assert.equal(s.itemIndex, 1);
    assert.equal(s.sectionIndex, 0);
  });

  test('video: espera, se reproduce con NEXT y termina solo', () => {
    let s = run([{ type: 'GOTO_ITEM', index: 2 }]);
    assert.equal(projState(items, s).kind, 'logo');
    assert.deepEqual(nextLabel(items, s), { label: '▶ Reproducir video', disabled: false });
    s = run([{ type: 'NEXT' }], s);
    assert.equal(s.videoPlaying, true);
    assert.equal(projState(items, s).kind, 'video');
    assert.deepEqual(nextLabel(items, s), { label: 'Terminar video', disabled: false });
    assert.equal(run([{ type: 'TOGGLE_BLANK' }], s).blank, false);
    assert.equal(run([{ type: 'VIDEO_ENDED' }], s).videoPlaying, false);
    assert.equal(run([{ type: 'PREV' }], s).videoPlaying, false);
    assert.equal(run([{ type: 'PREV' }], s).itemIndex, 2);
    assert.equal(run([{ type: 'STOP_VIDEO' }], s).videoPlaying, false);
  });

  test('VIDEO_ENDED con otro elemento avanza', () => {
    const list: LiveItem[] = [{ kind: 'video', id: 'v', title: 'Bienvenida' }, items[1]];
    let s = liveReducer(list, INITIAL_STATE, { type: 'NEXT' });
    assert.deepEqual(nextLabel(list, s), { label: 'Terminar video y seguir', disabled: false });
    s = liveReducer(list, s, { type: 'VIDEO_ENDED' });
    assert.equal(s.itemIndex, 1);
    assert.equal(s.videoPlaying, false);
  });

  test('fin del servicio', () => {
    const list = [items[1]];
    const s = liveReducer(list, INITIAL_STATE, { type: 'NEXT' });
    assert.deepEqual(nextLabel(list, s), { label: 'Fin del servicio', disabled: true });
    assert.equal(liveReducer(list, s, { type: 'NEXT' }), s);
  });

  test('pantalla en blanco: solo con letra y cualquier navegación la limpia', () => {
    let s = run([{ type: 'NEXT' }, { type: 'TOGGLE_BLANK' }]);
    assert.equal(s.blank, true);
    assert.equal(projState(items, s).kind, 'logo');
    assert.equal(canBlank(items, s), true);
    s = run([{ type: 'NEXT' }], s);
    assert.equal(s.blank, false);
    assert.equal(run([{ type: 'TOGGLE_BLANK' }]).blank, false);
  });

  test('PREV retrocede partes y elementos', () => {
    let s = run([{ type: 'NEXT' }, { type: 'NEXT' }, { type: 'PREV' }]);
    assert.equal(s.sectionIndex, 1);
    s = run([{ type: 'GOTO_ITEM', index: 1 }, { type: 'PREV' }]);
    assert.equal(s.itemIndex, 0);
    assert.equal(s.sectionIndex, 0);
  });

  test('GOTO_SECTION, pista y avisos', () => {
    let s = run([{ type: 'GOTO_SECTION', index: 3 }]);
    assert.equal(s.sectionIndex, 3);
    s = run([{ type: 'TRACK_PLAY_PAUSE' }], s);
    assert.equal(s.trackPlaying, true);
    assert.equal(run([{ type: 'NEXT' }], s).trackPlaying, true);
    assert.equal(run([{ type: 'GOTO_ITEM', index: 1 }], s).trackPlaying, false);
    assert.equal(run([{ type: 'GOTO_ITEM', index: 1 }, { type: 'TRACK_PLAY_PAUSE' }]).trackPlaying, false);
    s = run([{ type: 'SEND_MESSAGE', text: '  Repetir coro  ' }], s);
    assert.equal(s.message, 'Repetir coro');
    assert.equal(s.messageSeq, 1);
    assert.equal(run([{ type: 'SEND_MESSAGE', text: 'x'.repeat(60) }]).message?.length, 40);
    assert.equal(run([{ type: 'CLEAR_MESSAGE' }], s).message, null);
  });

  test('un video que se reproduce corta la pista', () => {
    const list: LiveItem[] = [{ kind: 'video', id: 'v', title: 'v' }];
    const s = liveReducer(list, { ...INITIAL_STATE, trackPlaying: true }, { type: 'NEXT' });
    assert.equal(s.trackPlaying, false);
  });

  test('upNext para la vista de músicos', () => {
    assert.equal(upNext(items, INITIAL_STATE).kind, 'section');
    const last = run([{ type: 'GOTO_SECTION', index: 4 }]);
    const n = upNext(items, last);
    assert.equal(n.kind === 'item' && n.item.title, 'Santo');
    assert.equal(upNext(items, run([{ type: 'GOTO_ITEM', index: 2 }])).kind, 'end');
  });

  test('una parte de solo acordes proyecta el logo, no una pantalla vacía', () => {
    const list: LiveItem[] = [song('Instrumental', 'Verso 1\nHola\n\nInterludio\n[G] [D] [Em]')];
    const s = liveReducer(list, INITIAL_STATE, { type: 'NEXT' });
    assert.equal(s.sectionIndex, 1);
    assert.equal(projState(list, s).kind, 'logo');
    assert.equal(canBlank(list, s), false);
  });

  test('clampState ajusta índices si el servicio cambió', () => {
    const s = clampState([items[1]], { ...INITIAL_STATE, itemIndex: 2, sectionIndex: 9, videoPlaying: true });
    assert.equal(s.itemIndex, 0);
    assert.equal(s.sectionIndex, 1);
    assert.equal(s.videoPlaying, false);
  });
});

describe('presentaciones en vivo', () => {
  const deck: LiveItem = { kind: 'slides', id: 'sermon', title: 'Sermón', mediaId: 'm1', count: 3 };
  const items: LiveItem[] = [deck, { kind: 'song', id: 'cierre', title: 'Cierre', sections: parseSong('Coro\nAmén'), hasTrack: false }];
  const run = (events: LiveEvent[], s: LiveState = INITIAL_STATE) => events.reduce((acc, e) => liveReducer(items, acc, e), s);

  test('arranca en la primera diapositiva y avanza de a una', () => {
    const p = projState(items, INITIAL_STATE);
    assert.equal(p.kind === 'slide' && p.index, 0);
    assert.deepEqual(nextLabel(items, INITIAL_STATE), { label: 'Siguiente: diapositiva 2 de 3', disabled: false });
    const s = run([{ type: 'NEXT' }, { type: 'NEXT' }]);
    assert.equal(s.sectionIndex, 2);
    assert.deepEqual(nextLabel(items, s), { label: 'Siguiente: ♪ Cierre', disabled: false });
    assert.equal(run([{ type: 'NEXT' }], s).itemIndex, 1);
    assert.equal(run([{ type: 'PREV' }], s).sectionIndex, 1);
  });

  test('saltar a una diapositiva, pantalla en blanco y lo que sigue', () => {
    let s = run([{ type: 'GOTO_SECTION', index: 2 }]);
    assert.equal(s.sectionIndex, 2);
    assert.equal(run([{ type: 'GOTO_SECTION', index: 5 }]).sectionIndex, 0);
    assert.equal(canBlank(items, s), true);
    s = run([{ type: 'TOGGLE_BLANK' }], s);
    assert.equal(projState(items, s).kind, 'logo');
    const n = upNext(items, INITIAL_STATE);
    assert.equal(n.kind === 'slide' && n.index, 1);
  });

  test('una presentación que todavía se convierte muestra el logo y se salta con Siguiente', () => {
    const pending: LiveItem[] = [{ ...deck, count: 0 }, items[1]];
    assert.equal(projState(pending, INITIAL_STATE).kind, 'logo');
    assert.deepEqual(nextLabel(pending, INITIAL_STATE), { label: 'Siguiente: ♪ Cierre', disabled: false });
    assert.equal(liveReducer(pending, INITIAL_STATE, { type: 'NEXT' }).itemIndex, 1);
    assert.equal(canBlank(pending, INITIAL_STATE), false);
  });

  test('clampState ajusta la diapositiva si la presentación cambió', () => {
    assert.equal(clampState(items, { ...INITIAL_STATE, sectionIndex: 9 }).sectionIndex, 2);
  });
});

describe('importación', () => {
  test('nombres de partes en varios idiomas', () => {
    assert.equal(parseSectionLine('[Chorus]')?.heading, 'Coro');
    assert.equal(parseSectionLine('CORO:')?.heading, 'Coro');
    assert.equal(parseSectionLine('Verse 2')?.heading, 'Verso 2');
    assert.equal(parseSectionLine('(Estribillo x2)')?.heading, 'Coro');
    assert.equal(parseSectionLine('Pre-Chorus')?.heading, 'Pre-coro');
    assert.equal(parseSectionLine('Pre coro 2:')?.heading, 'Pre-coro 2');
    assert.equal(parseSectionLine('Refrão')?.heading, 'Coro');
    assert.equal(parseSectionLine('V1')?.heading, 'Verso 1');
    assert.equal(parseSectionLine('Verso II')?.heading, 'Verso 2');
    assert.equal(parseSectionLine('Outro')?.heading, 'Final');
    assert.deepEqual(parseSectionLine('Intro: G D Em C'), { heading: 'Intro', rest: 'G D Em C', restKind: 'chords' });
    assert.equal(parseSectionLine('Coro: Fiel eres, Señor')?.restKind, 'lyric');
  });

  test('la letra no se confunde con nombres de partes', () => {
    assert.equal(parseSectionLine('Solo tú eres santo'), null);
    assert.equal(parseSectionLine('Al final'), null);
    assert.equal(parseSectionLine('Coro de ángeles'), null);
    assert.equal(parseSectionLine('C'), null);
    assert.equal(parseSectionLine('V'), null);
  });

  test('acordes sobre la letra se unen por columna', () => {
    const [song] = importSongs(
      ['Fiel eres', '', 'Tono: G', '', '[Verse 1]', 'G              D', 'Cuando la noche se hace larga', '', '[Chorus]', 'C        G', 'Fiel eres, Señor', '', '[Chorus]'].join('\n'),
    );
    assert.equal(song.format, 'chords-over-lyrics');
    assert.equal(song.title, 'Fiel eres');
    assert.equal(song.key, 'G');
    assert.equal(song.keyFound, true);
    assert.equal(song.text, 'Verso 1\n[G]Cuando la noche [D]se hace larga\n\nCoro\n[C]Fiel eres[G], Señor\n\nCoro');
    assert.equal(partsSummary(parseSong(song.text)), 'V1 · C · C');
  });

  test('línea de solo acordes, intro con acordes y acordes más largos que la letra', () => {
    const [song] = importSongs('Intro: G  D  Em  C\n\nG        D        Em\nYo te amo\n\nC  D\n\nOtra línea', 'mi-cancion.txt');
    assert.equal(song.title, 'mi-cancion');
    assert.equal(song.text, 'Intro\n[G] [D] [Em] [C]\n\n[G]Yo te amo[D]         [Em]\n\n[C] [D]\n\nOtra línea');
  });

  test('cifrado latino', () => {
    const [song] = importSongs('Coro\nDO        SOL\nFiel eres, Señor\nLAm       FA\nTu amor no cambiará');
    assert.equal(song.text, 'Coro\n[C]Fiel eres, [G]Señor\n[Am]Tu amor no [F]cambiará');
  });

  test('un solo renglón de cifrado latino se reconoce', () => {
    const [song] = importSongs('Coro\nDO        SOL\nFiel eres, Señor\nmi sol si la');
    assert.equal(song.text, 'Coro\n[C]Fiel eres, [G]Señor\nmi sol si la');
  });

  test('una palabra suelta con mayúscula no se toma como acorde', () => {
    const [song] = importSongs('Si\nTú estás aquí');
    assert.equal(song.format, 'lyrics');
  });

  test('la letra en minúscula no se confunde con cifrado latino', () => {
    const [song] = importSongs('mi sol\nsi la\nCantaré a mi Dios');
    assert.equal(song.format, 'lyrics');
  });

  test('"La la la" no es cifrado latino', () => {
    const [song] = importSongs('La la la\nCantaré');
    assert.equal(song.format, 'lyrics');
    assert.equal(song.text, 'La la la\nCantaré');
  });

  test('ChordPro con directivas', () => {
    const text = [
      '{title: Santo y digno}',
      '{artist: Ejemplo}',
      '{key: D}',
      '{capo: 2}',
      '# comentario',
      '{comment: Verse 1}',
      '[D]Santo, santo [A]es el Señor',
      '',
      '{start_of_chorus}',
      '[G]Digno eres [D]tú',
      '{end_of_chorus}',
      '',
      '{chorus}',
    ].join('\n');
    assert.equal(detectFormat(text), 'chordpro');
    const [song] = importSongs(text);
    assert.equal(song.title, 'Santo y digno');
    assert.equal(song.author, 'Ejemplo');
    assert.equal(song.key, 'D');
    assert.equal(song.text, 'Verso 1\n[D]Santo, santo [A]es el Señor\n\nCoro\n[G]Digno eres [D]tú\n\nCoro');
    assert.equal(partsSummary(parseSong(song.text)), 'V1 · C · C');
  });

  test('ChordPro con varias canciones', () => {
    const songs = importSongs('{t: Uno}\n[C]Hola\n{new_song}\n{t: Dos}\n[G]Chau');
    assert.deepEqual(
      songs.map((s) => s.title),
      ['Uno', 'Dos'],
    );
  });

  test('OpenSong', () => {
    const xml =
      '<?xml version="1.0" encoding="UTF-8"?><song><title>Grande es tu fidelidad</title><author>Ejemplo</author><key>Eb</key><lyrics>[V1]\n.Eb       Ab\n Grande es tu fidelidad\n[C]\n.Bb\n Oh Dios &amp; Padre</lyrics></song>';
    const [song] = importSongs(xml);
    assert.equal(song.format, 'opensong');
    assert.equal(song.title, 'Grande es tu fidelidad');
    assert.equal(song.key, 'Eb');
    assert.equal(song.text, 'Verso 1\n[Eb]Grande es [Ab]tu fidelidad\n\nCoro\n[Bb]Oh Dios & Padre');
  });

  test('OpenLyrics con orden de versos y acordes', () => {
    const xml =
      '<song xmlns="http://openlyrics.info/namespace/2009/song"><properties><titles><title>Cuán grande</title></titles><verseOrder>v1 c v1 c</verseOrder></properties><lyrics><verse name="v1"><lines><chord name="G"/>Señor mi Dios<br/>al <chord root="C" structure="m"/>contemplar</lines></verse><verse name="c"><lines>Mi corazón</lines></verse></lyrics></song>';
    const [song] = importSongs(xml);
    assert.equal(song.format, 'openlyrics');
    assert.equal(song.title, 'Cuán grande');
    assert.equal(song.text, 'Verso 1\n[G]Señor mi Dios\nal [Cm]contemplar\n\nCoro\nMi corazón\n\nVerso 1\n\nCoro');
    assert.equal(partsSummary(parseSong(song.text)), 'V1 · C · V1 · C');
  });

  test('letra sola con título y artista en la primera línea', () => {
    const [song] = importSongs('Mi canción - Autora\n\nPrimera estrofa\nsigue\n\nEstribillo:\nEl coro');
    assert.equal(song.title, 'Mi canción');
    assert.equal(song.author, 'Autora');
    assert.equal(song.text, 'Primera estrofa\nsigue\n\nCoro\nEl coro');
    assert.equal(song.key, 'C');
    assert.equal(song.keyFound, false);
  });

  test('tablaturas y metadatos se descartan', () => {
    const [song] = importSongs('Capo 2\nTempo: 72\ne|---0---2---|\nB|---1---3---|\n\nG\nHola');
    assert.equal(song.text, '[G]Hola');
  });

  test('tono: normalización y deducción', () => {
    assert.equal(normalizeKey('Em'), 'G');
    assert.equal(normalizeKey('Db'), 'C#');
    assert.equal(normalizeKey('Sol'), 'G');
    assert.equal(normalizeKey('A#'), 'Bb');
    assert.equal(guessKey('[G]a [C]b [D]c [Em]d [G]e'), 'G');
    assert.equal(guessKey('[D]a [G]b [A]c [Bm]d [D]e'), 'D');
    assert.equal(guessKey('sin acordes'), null);
  });
});

describe('followItem: el servicio cambia en vivo', () => {
  const video = (id: string): LiveItem => ({ kind: 'video', id, title: id });
  const [a, b, c, nueva] = ['a', 'b', 'c', 'nueva'].map(video);
  const at = (itemIndex: number): LiveState => ({ ...INITIAL_STATE, itemIndex, videoPlaying: true });

  test('agregar después del actual no cambia nada', () => {
    const s = at(1);
    assert.equal(followItem([a, b, c], [a, b, nueva, c], s), s);
  });

  test('agregar o quitar antes del actual lo sigue por su id, sin cortar el video', () => {
    assert.deepEqual(followItem([a, b, c], [a, nueva, b, c], at(1)), at(2));
    assert.deepEqual(followItem([a, b, c], [b, c], at(2)), at(1));
  });

  test('si el actual ya no está, ajusta el índice', () => {
    assert.equal(followItem([a, b, c], [a, b], at(2)).itemIndex, 1);
  });
});

describe('LiveSync: varios controles a la vez', () => {
  const video = (id: string): LiveItem => ({ kind: 'video', id, title: id });
  const base = ['a', 'b', 'c', 'd'].map(video);
  const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));
  /** Con margen: la prueba no debe depender de lo ocupado que esté el equipo. */
  const wait = (ms: number) => delay(ms * 8);

  /** Imita al servidor: una versión, rechazo si no se parte de la última y reparto a todos. */
  function room() {
    let current: Snapshot | null = null;
    const controls: LiveSync[] = [];
    const down = new Set<string>();
    const join = (origin: string, refetch = () => {}) => {
      const sync = new LiveSync({
        origin,
        refetch,
        onChange: () => {},
        retryMs: 15,
        settleMs: 2000,
        publish: async (body: PublishBody) => {
          await delay(3);
          if (down.has(origin)) throw new Error('sin conexión');
          if (current && body.base !== undefined && body.base !== current.v && current.origin !== body.origin) return { ok: false, snapshot: current };
          const snapshot: Snapshot = { state: body.state, rev: body.rev, origin, at: Date.now(), v: Math.max(Date.now(), (current?.v ?? 0) + 1) };
          current = snapshot;
          setTimeout(() => controls.forEach((c, i) => !down.has(names[i]) && c.receive(snapshot)), 2);
          return { ok: true, snapshot };
        },
      });
      controls.push(sync);
      names.push(origin);
      sync.setService(base, 'r1');
      if (current) sync.receive(current);
      return sync;
    };
    const names: string[] = [];
    return { join, down, server: () => current, resend: () => controls.forEach((c) => current && c.receive(current)) };
  }

  test('lo que cambia un control aparece en el otro', async () => {
    const r = room();
    const [a, b] = [r.join('a'), r.join('b')];
    a.dispatch({ type: 'GOTO_ITEM', index: 2 });
    await wait(20);
    assert.equal(b.state.itemIndex, 2);
    b.dispatch({ type: 'PREV' });
    await wait(20);
    assert.equal(a.state.itemIndex, 1);
    assert.equal(r.join('c').state.itemIndex, 1);
  });

  test('dos cambios simultáneos: todos terminan con el mismo', async () => {
    const r = room();
    const [a, b] = [r.join('a'), r.join('b')];
    a.dispatch({ type: 'GOTO_ITEM', index: 1 });
    await wait(20);
    a.dispatch({ type: 'GOTO_ITEM', index: 2 });
    b.dispatch({ type: 'GOTO_ITEM', index: 3 });
    await wait(40);
    assert.equal(a.state.itemIndex, r.server()!.state.itemIndex);
    assert.equal(b.state.itemIndex, r.server()!.state.itemIndex);
  });

  test('varios toques seguidos no se pierden', async () => {
    const r = room();
    const [a, b] = [r.join('a'), r.join('b')];
    for (const index of [1, 2, 3, 2, 1, 3]) a.dispatch({ type: 'GOTO_ITEM', index });
    await wait(50);
    assert.equal(a.state.itemIndex, 3);
    assert.equal(b.state.itemIndex, 3);
  });

  test('al volver la conexión no pisa lo que hizo otro; si nadie tocó nada, lo propio vale', async () => {
    const r = room();
    const [a, b] = [r.join('a'), r.join('b')];
    a.dispatch({ type: 'GOTO_ITEM', index: 1 });
    await wait(20);
    r.down.add('a');
    a.dispatch({ type: 'GOTO_ITEM', index: 3 });
    await wait(10);
    assert.equal(a.online, false);
    assert.equal(a.state.itemIndex, 3);
    b.dispatch({ type: 'GOTO_ITEM', index: 2 });
    await wait(20);
    r.down.delete('a');
    await wait(50);
    assert.equal(a.state.itemIndex, 2);
    r.down.add('a');
    a.dispatch({ type: 'GOTO_ITEM', index: 0 });
    await wait(10);
    r.down.delete('a');
    await wait(50);
    assert.equal(a.online, true);
    assert.equal(b.state.itemIndex, 0);
  });

  test('un video suena solo en el control que lo inició', async () => {
    const r = room();
    const [a, b] = [r.join('a'), r.join('b')];
    a.dispatch({ type: 'NEXT' });
    await wait(20);
    assert.equal(b.state.videoPlaying, true);
    assert.equal(a.mediaHere, true);
    assert.equal(b.mediaHere, false);
    b.dispatch({ type: 'VIDEO_PAUSE_TOGGLE' });
    await wait(20);
    assert.equal(a.state.videoPaused, true);
    assert.equal(a.mediaHere, true);
  });

  test('una canción insertada: el otro control espera la lista nueva y no muestra otra', async () => {
    const r = room();
    let asked = 0;
    const a = r.join('a');
    const b = r.join('b', () => asked++);
    a.dispatch({ type: 'GOTO_ITEM', index: 1 });
    await wait(20);
    const next = [base[0], video('nueva'), ...base.slice(1)];
    a.setService(next, 'r2');
    assert.equal(a.state.itemIndex, 2);
    await wait(15);
    assert.equal(asked, 1);
    assert.equal(b.state.itemIndex, 1);
    b.setService(next, 'r2');
    assert.equal(b.state.itemIndex, 2);
    await wait(60);
    assert.equal(b.state.itemIndex, 2);
  });
});
