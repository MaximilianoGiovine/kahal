/** Pruebas de la búsqueda de canciones. No necesitan base de datos: `npm run test:songs`. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { lyricLines, matchingLine, searchSongs } from '../src/worship/song-search';

const songs = [
  { title: 'Alabanza al Rey', author: 'Coro Central', text: 'Verso 1\n[G]Su[C]blime gracia\nque me salvó' },
  { title: 'Canta, corazón', author: null, text: 'Coro\n[D]Hoy canto' },
  { title: 'Corazón nuevo', author: 'Ana Núñez', text: 'Verso 1\nHazme de nuevo' },
];
const find = (q: string) => searchSongs(songs, q).map((s) => s.title);

describe('búsqueda de canciones', () => {
  it('ignora tildes, mayúsculas y signos, y pone primero el comienzo del título', () => {
    assert.deepEqual(find('CORAZON'), ['Corazón nuevo', 'Canta, corazón']);
    assert.deepEqual(find('canta corazón'), ['Canta, corazón']);
  });
  it('encuentra la letra aunque haya acordes o saltos de línea en medio', () => {
    assert.deepEqual(find('sublime gracia que me salvo'), ['Alabanza al Rey']);
  });
  it('busca por autor, y combina título y autor en cualquier orden', () => {
    assert.deepEqual(find('nunez corazon'), ['Corazón nuevo']);
  });
  it('los encabezados de las partes no cuentan como letra', () => {
    assert.deepEqual(find('verso'), []);
    assert.deepEqual(lyricLines('Coro\n[D]Hoy canto\n\n[G]'), ['Hoy canto']);
  });
  it('muestra la línea que coincide, aunque la frase siga en la siguiente', () => {
    assert.equal(matchingLine(songs[0].text, 'que me salvo'), 'que me salvó');
    assert.equal(matchingLine(songs[0].text, 'sublime gracia que'), 'Sublime gracia');
    assert.equal(matchingLine(songs[0].text, 'alabanza'), null);
    assert.equal(matchingLine(songs[0].text, ''), null);
  });
  it('sin texto devuelve todo; con solo signos, nada', () => {
    assert.equal(find('  ').length, 3);
    assert.equal(find('%').length, 0);
  });
});
