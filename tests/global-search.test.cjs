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
    fs.mkdirSync(path.join(dir, 'checks'));
    fs.writeFileSync(path.join(dir, 'checks', 'ru-mow.json'), JSON.stringify({ n1: ['none', '', '2026-12-01', 'd'] }));
    const result = build(dir);
    const raw = fs.readFileSync(path.join(dir, 'search-index.json'), 'utf8');
    const payload = JSON.parse(raw);
    assert.equal(result.places, 2);
    assert.equal(payload.version, 3);
    assert.equal(payload.places.filter(p => p[0] === 'n1').length, 1);
    assert.equal(globalSearch.prepare(payload, { beauty: { name: 'Салон красоты', syn: [] } }).places.find(p => p.id === 'n1').siteStatus, 'Сайт пока не подтверждён');
    assert.equal(payload.places.find(p => p[0] === 'n1')[9], 1);
    assert.equal(payload.places.find(p => p[0] === 'n2')[9], 0);
    assert.ok(payload.cities.some(c => c[0] === 'Москва'));
    assert.ok(!raw.includes('secret@example.org'));
    assert.ok(!raw.includes('+7 999'));
    assert.match(JSON.parse(fs.readFileSync(path.join(dir, 'index.json'))).searchVersion, /^[0-9a-f]{16}$/);
  } finally {
    for (const name of files) if (fs.existsSync(path.join(dir, name))) fs.unlinkSync(path.join(dir, name));
    fs.unlinkSync(path.join(dir, 'checks', 'ru-mow.json'));
    fs.rmdirSync(path.join(dir, 'checks'));
    fs.rmdirSync(dir);
  }
});

test('фильтры действуют до ограничения выдачи, а счётчик показывает все заведения', () => {
  const categories = { beauty: { name: 'Салон красоты', syn: [] }, barber: { name: 'Барбершоп', syn: [] } };
  const rows = Array.from({ length: 15 }, (_, i) => [
    `n${i}`, `Луна ${i}`, 55.75, i % 2 ? 49.12 : 37.61,
    i % 2 ? 'Казань' : 'Москва', '', 'ru-ta', i === 13 ? 'barber' : 'beauty',
    i === 11 ? 2 : 7, i === 9 ? 0 : 1
  ]);
  const index = globalSearch.prepare({ version: 3, places: rows,
    cities: [['Москва', 55.75, 37.61, '', 100], ['Казань', 55.75, 49.12, '', 80]] }, categories);
  const all = globalSearch.searchResults(index, 'Луна', categories, search.score, null);
  assert.equal(all.totalPlaces, 15);
  assert.equal(all.results.filter(x => x.type === 'place').length, 12);
  const filtered = globalSearch.searchResults(index, 'Луна', categories, search.score, null,
    { category: 'beauty', city: 'Казань', noSite: true, hasContact: true });
  assert.equal(filtered.totalPlaces, 4);
  assert.ok(filtered.results.filter(x => x.type === 'place').every(x =>
    x.place.city === 'Казань' && x.place.cat === 'beauty' && x.place.siteCode !== 2 && x.place.hasContact));
});
test('сайт сети, подтверждённый компанией, исключает её из поиска без сайта', () => {
  const info = require('../site-info.js');
  const p = { site: 'https://old.example.org/' };
  const url = 'https://chain.example.org/';
  info.applyReport(p, ['own', url, '2026-12-29', 'b', p.site], ['unknown', '2026-12-29', url]);
  assert.equal(info.kind(p), 'own');
  assert.equal(info.describe(p).label, 'Сайт сети');
  assert.match(info.describe(p).detail, /филиал/);
  const categories = { cafe: { name: 'Кафе', syn: [] } };
  const code = globalSearch.SITE_LABELS.indexOf(info.describe(p).label);
  const index = globalSearch.prepare({ version: 3, places: [
    ['n1', 'Кофейня Луна', 59.94, 30.35, '', '', 'ru-spe', 'cafe', code, 1]
  ], cities: [] }, categories);
  assert.equal(globalSearch.searchResults(index, 'Луна', categories, search.score, null).totalPlaces, 1);
  assert.equal(globalSearch.searchResults(index, 'Луна', categories, search.score, null, { noSite: true }).totalPlaces, 0);
});

test('уже отмеченные в блокноте исключаются до ограничения выдачи по всей базе', () => {
  const categories = { beauty: { name: 'Салон', syn: [] } };
  const places = Array.from({length: 16}, (_, i) =>
    ['n' + i, 'Луна', 55.75, 37.61, 'Москва', 'Улица Луна, ' + i, 'ru-mow', 'beauty', 0, 1]);
  const index = globalSearch.prepare({ version: 3, places, cities: [] }, categories);
  const filters = { excludeIds: new Set(places.slice(0, 15).map(p => p[0])), hasContact: true };
  const result = globalSearch.searchResults(index, 'Луна', categories, search.score, null, filters);
  assert.equal(result.totalPlaces, 1);
  assert.deepEqual(globalSearch.suggestPlaces(index, 'Луна', categories, search.score, null, 6, filters).map(p => p.id), ['n15']);
  assert.equal(globalSearch.searchResults(index, 'Луна', categories, search.score, null).totalPlaces, 16);
});

test('сайт-визитка не попадает в фильтр без сайта', () => {
  const categories = { beauty: { name: 'Салон красоты', syn: [] } };
  const index = globalSearch.prepare({ version: 3, places: [
    ['n1', 'Art age', 55.775556, 49.13315, 'Казань', '', 'ru-ta', 'beauty', 10, 1]
  ], cities: [] }, categories);
  assert.equal(globalSearch.searchResults(index, 'Art age', categories, search.score, null).totalPlaces, 1);
  assert.equal(globalSearch.searchResults(index, 'Art age', categories, search.score, null, { noSite: true }).totalPlaces, 0);
});

test('единая выдача различает одноимённые заведения и предлагает адрес', () => {
  const categories = { beauty: { name: 'Салон красоты', syn: ['салон'] } };
  const index = globalSearch.prepare({ version: 2,
    places: [['n1', 'Луна', 55.75, 37.61, 'Москва', 'Тверская улица, 1', 'ru-mow', 'beauty', 7],
      ['n2', 'Луна', 55.76, 49.12, 'Казань', 'Баумана улица, 2', 'ru-ta', 'beauty', 2],
      ['n3', 'Солнце', 55.761, 49.121, '', 'Баумана улица, 4', 'ru-ta', 'beauty', 0]],
    cities: [['Москва', 55.75, 37.61, '', 100], ['Казань', 55.76, 49.12, '', 80]]
  }, categories);
  const places = globalSearch.suggestResults(index, 'Луна', categories, search.score, { lat: 55.75, lon: 37.61 })
    .filter(result => result.type === 'place').map(result => result.place);
  assert.equal(places.length, 2);
  assert.deepEqual(places.map(p => p.city).sort(), ['Казань', 'Москва']);
  assert.equal(places[0].siteStatus, 'Сайт пока не подтверждён');
  const addressResults = globalSearch.suggestResults(index, 'Баумана', categories, search.score, null);
  assert.ok(addressResults.some(result => result.type === 'address' && result.address.city === 'Казань'));
  assert.equal(addressResults.filter(result => result.type === 'address' && result.address.address === 'Баумана улица' && result.address.city === 'Казань').length, 1);
  assert.ok(addressResults.some(result => result.type === 'place' && result.place.id === 'n2'));
  assert.equal(globalSearch.suggestResults(index, 'Казань', categories, search.score, null)[0].type, 'city');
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
