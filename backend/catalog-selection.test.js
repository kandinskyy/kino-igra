const { test } = require('node:test');
const assert = require('node:assert/strict');
const catalog = require('./movies.json');
const collection = require('../shared/superhero-catalog.json').works;
const { validCategorySelection, selectedCatalog } = require('./catalog-selection');
const { draw, reroll } = require('./room-actions');

test('special collection is exclusive while ordinary combinations remain valid', () => {
  for (const selection of [['films'], ['films', 'cartoons'], ['superheroes'], ['superheroes', 'superheroes'], ['superhero_characters']]) {
    assert.equal(validCategorySelection(selection), true);
  }
  for (const selection of [null, 'films', [], ['unknown'], [{}], ['superheroes', 'films'], ['cartoons', 'superheroes'], ['superhero_characters', 'films'], ['superhero_characters', 'superheroes']]) {
    assert.equal(validCategorySelection(selection), false);
    assert.throws(() => selectedCatalog(catalog, selection));
  }
});

test('character collection binds every unique identity to its packaged portrait', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const characters = require('../shared/kinonames/catalog.json').records;
  const portraits = require('../frontend/src/kinonames/portraits.json');
  const nameplates = new Set(require('../shared/kinonames/marvel-snap-expansion.json').records.map(record => record.id));
  const pool = selectedCatalog(catalog, ['superhero_characters']);
  assert.equal(pool.length, characters.length);
  assert.equal(new Set(pool.map(item => item.id)).size, pool.length);
  for (const item of pool) {
    assert.equal(item.title, characters.find(character => character.id === item.id).name);
    assert.equal(item.kind, 'character');
    if (nameplates.has(item.id) && !portraits[item.id]) {
      assert.equal(item.posterUrl, null);
      continue;
    }
    assert.equal(item.posterUrl, portraits[item.id].src);
    assert.match(item.posterUrl, /^\/kinonames\/portraits\/kn-[\w-]+\.webp$/);
    assert.ok(fs.statSync(path.join(__dirname, '../frontend/public', item.posterUrl)).size > 0);
  }
  pool[0].title = 'changed';
  assert.notEqual(selectedCatalog(catalog, ['superhero_characters'])[0].title, 'changed');
  assert.ok(!selectedCatalog(catalog, ['films']).some(item => item.kind === 'character'));
});

test('Marvel and DC collection references unique films, series and animation without copying records', () => {
  assert.equal(new Set(collection.map(work => work.id)).size, collection.length);
  for (const work of collection) {
    const original = catalog.find(movie => movie.id === work.id);
    assert.ok(original, work.id);
    assert.equal(original.title, work.title);
    assert.ok(['films', 'series', 'cartoons'].includes(original.category), work.title);
    assert.ok(['marvel', 'dc'].includes(work.franchise), work.title);
  }
  const pool = selectedCatalog(catalog, ['superheroes']);
  assert.equal(pool.length, collection.length);
  assert.ok(!pool.some(movie => /^(Суперсемейка|Хеллбой|НЕПОБЕДИМЫЙ|Черепашки-ниндзя|Пипец)/.test(movie.title)));
  assert.ok(pool.some(movie => movie.title.startsWith('Человек-паук: Через вселенные')));
  assert.ok(pool.some(movie => movie.category === 'cartoons'));
  for (const name of ['Локи (', 'Миротворец (', 'Пингвин (', 'Флэш (', 'Тайны Смолвиля (']) {
    assert.ok(pool.some(movie => movie.category === 'series' && movie.title.startsWith(name)), name);
  }
  assert.ok(pool.every(movie => catalog.includes(movie)));
  const duplicated = selectedCatalog([...catalog, ...catalog], ['superheroes']);
  assert.equal(duplicated.length, pool.length);
  assert.ok(selectedCatalog(catalog, ['films']).some(movie => !pool.includes(movie)));
});

test('superhero rounds and rerolls stay inside their collection even after history exhaustion', () => {
  for (const category of ['superheroes', 'superhero_characters']) {
  const ids = new Set(selectedCatalog(catalog, [category]).map(work => work.id));
  for (const mode of ['original', 'opinion']) {
    const room = { categories: [category], mode, state: 'round_start', host: 'a', criticId: 'b', phase: 'critic', roundId: 1,
      players: [{ id: 'a', connected: true }, { id: 'b', connected: true }], ratings: {} };
    for (let round = 0; round < 30; round++) {
      room.movies = draw(room, catalog, 5);
      assert.equal(new Set(room.movies.map(movie => movie.id)).size, 5);
      assert.ok(room.movies.every(movie => ids.has(movie.id)));
    }
    const before = room.movies.map(movie => movie.id);
    room.usedMovieIds = catalog.map(movie => movie.id);
    room.usedMovieTitles = [];
    const replacement = reroll(room, mode === 'opinion' ? 'b' : 'a', before[0], 1, catalog);
    assert.ok(ids.has(replacement.id));
    assert.ok(!before.includes(replacement.id));
    assert.equal(new Set(room.movies.map(movie => movie.id)).size, 5);
  }
  }
});

test('a character pool of exactly five can play again and cannot reroll outside its universe', () => {
  const room = { categories: ['superhero_characters'], characterUniverses: ['Sonic'], mode: 'original',
    state: 'round_start', host: 'a', roundId: 1, players: [{ id: 'a', connected: true }, { id: 'b', connected: true }], ratings: {} };
  room.movies = draw(room, catalog, 5);
  const originalIds = room.movies.map(character => character.id);
  const usedIds = [...room.usedMovieIds];
  assert.throws(() => reroll(room, 'a', originalIds[0], 1, catalog), /нет свободного персонажа/);
  assert.deepEqual(room.movies.map(character => character.id), originalIds);
  assert.deepEqual(room.usedMovieIds, usedIds);
  for (let round = 0; round < 2; round++) {
    assert.deepEqual(new Set(draw(room, catalog, 5).map(character => character.id)), new Set(originalIds));
  }
});
