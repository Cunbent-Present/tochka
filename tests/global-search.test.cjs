const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { build } = require('../scripts/build_search_index.cjs');
const search = require('../search.js');
const globalSearch = require('../global-search.js');

test('the generated public index omits contacts and deduplicates overlapping files', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tochka-search-'));
  const files = ['index.json', 'ru-mow.json', 'moscow.json', 'search-index.json'];
  try {
    fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify({
      regions: [{ slug: 'ru-mow', name: 'Москва', count: 1 }],
      cities: [{ slug: 'moscow', name: 'Москва', count: 2, lat: 55.75, lon: 37.61 }]
    }));
    const place = ['n1', 55.75, 37.61, { name: 'Салон Тест', shop: 'beauty',
      'addr:city': 'Москва', 'addr:street': 'Тверская', phone: '+7 999 123-45-67', email: 'secret@example.org' }];
    fs.writeFileSync(path.join(dir, 'ru-mow.json'), JSON.stringify([place]));
    fs.writeFileSync(path.join(dir, 'moscow.json'), JSON.stringify([place,
      ['n2', 55.76, 37.62, { name: 'Второй салон', shop: 'hairdresser' }]]));
    const result = build(dir);
    const raw = fs.readFileSync(path.join(dir, 'search-index.json'), 'utf8');
    const payload = JSON.parse(raw);
    assert.equal(result.places, 2);
    assert.equal(payload.places.filter(p => p[0] === 'n1').length, 1);
    assert.ok(payload.cities.some(c => c[0] === 'Москва'));
    assert.ok(!raw.includes('secret@example.org'));
    assert.ok(!raw.includes('+7 999'));
    assert.match(JSON.parse(fs.readFileSync(path.join(dir, 'index.json'))).searchVersion, /^[0-9a-f]{16}$/);
  } finally {
    for (const name of files) if (fs.existsSync(path.join(dir, name))) fs.unlinkSync(path.join(dir, name));
    fs.rmdirSync(dir);
  }
});

test('national search finds a place and a city outside the current map area', () => {
  const categories = { beauty: { name: 'Салон красоты', syn: ['салон'] } };
  const index = globalSearch.prepare({ version: 1,
    places: [['n1', 'Луна', 55.75, 37.61, 'Москва', 'Тверская, 1', 'ru-mow', 'beauty'],
      ['n2', 'Звезда', 59.93, 30.33, 'Санкт-Петербург', 'Невский, 2', 'ru-spe', 'beauty']],
    cities: [['Москва', 55.75, 37.61, '', 100], ['Санкт-Петербург', 59.93, 30.33, '', 80]]
  }, categories);
  assert.equal(globalSearch.suggestPlaces(index, 'Звезда Невский', categories, search.score,
    { lat: 55.75, lon: 37.61 })[0].id, 'n2');
  assert.equal(globalSearch.suggestPlaces(index, 'Невский улица', categories, search.score,
    { lat: 55.75, lon: 37.61 })[0].id, 'n2');
  assert.equal(globalSearch.suggestPlaces(index, 'Звездаа', categories, search.score,
    { lat: 55.75, lon: 37.61 })[0].id, 'n2');
  assert.equal(globalSearch.suggestCities(index, 'Петербург')[0].name, 'Санкт-Петербург');
  assert.equal(globalSearch.nearestCity(index, 59.94, 30.34).name, 'Санкт-Петербург');
});
