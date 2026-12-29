const test = require('node:test');
const assert = require('node:assert/strict');
const info = require('../site-info.js');

test('замена доступна после повторной проверки и не подменяет новый адрес из OSM', () => {
  const old = 'https://old.example.org/', next = 'https://new.example.org/';
  const record = ['own', next, '2026-12-29', 'd', old];
  const p = { site: old };
  info.applyReport(p, record, ['ok', '2026-12-29', next]);
  assert.equal(p.site, next);
  assert.equal(info.describe(p).label, 'Сайт открывался');
  info.applyReport(p, record, ['unknown', '2027-01-30', next]);
  assert.equal(info.kind(p), 'own');
  assert.equal(p.site, next);
  const edited = { site: 'https://branch.example.org/' };
  info.applyReport(edited, record, ['ok', '2027-01-30', next]);
  assert.equal(edited.site, 'https://branch.example.org/');
  assert.equal(info.describe(edited).date, '');
});

test('пустое поле не доказывает отсутствие сайта', () => {
  const result = info.describe({});
  assert.equal(result.label, 'Нет данных о сайте');
  assert.match(result.detail, /может существовать/);
});
test('не найденная при проверке ссылка не называется отсутствующим сайтом', () => {
  const result = info.describe({ chk: { s: 'none', how: 'd', d: '2026-11-17' } });
  assert.equal(result.label, 'Сайт пока не подтверждён');
  assert.match(result.detail, /может существовать/);
  assert.match(result.method, /домена/);
  assert.equal(result.date, '2026-11-17');
});
test('сайт бренда не становится сайтом отдельного филиала', () => {
  const p = { brandSite: 'https://chain.example.ru' };
  assert.equal(info.kind(p), 'none');
  assert.equal(info.describe(p).label, 'Есть сайт бренда или оператора');
});
test('сайт, запись, соцсеть и каталог различаются по хосту', () => {
  for (const [url, type] of [['example.ru', 'own'], ['https://n123.yclients.com', 'booking'], ['taplink.cc/demo', 'booking'], ['vk.com/demo', 'social'], ['yandex.ru/maps/org/1', 'directory'], ['art-age.clients.site', 'minisite'], ['vk.com.example.ru', 'own']]) {
    assert.equal(info.type(url), type);
  }
});
test('сайт-визитка учитывается как сайт, но остаётся отличимым от отдельного домена', () => {
  const p = { site: 'https://art-age.clients.site/', chk: { s: 'own', url: 'https://art-age.clients.site/', d: '2026-12-02', how: 'y' } };
  assert.equal(info.kind(p), 'own');
  assert.equal(info.describe(p).label, 'Сайт-визитка');
  assert.match(info.describe(p).source, /Яндекс Бизнеса/);
});
test('вручную подтверждённая страница показывается с источником проверки', () => {
  const p = { site: 'https://studio-lime.clients.site/', chk: { s: 'own', url: 'https://studio-lime.clients.site/', d: '2026-12-02', how: 'm' },
    siteCheck: { status: 'ok', date: '2026-12-02', url: 'https://studio-lime.clients.site/' } };
  assert.equal(info.kind(p), 'own');
  assert.equal(info.describe(p).label, 'Сайт-визитка');
  assert.match(info.describe(p).source, /Сверено вручную/);
});
test('сайт-визитка, найденный автоматически, показывает способ сверки', () => {
  const p = { site: 'https://studio-lime.clients.site/', chk: { s: 'own', url: 'https://studio-lime.clients.site/', d: '2026-12-02', how: 'c' } };
  assert.equal(info.describe(p).label, 'Сайт-визитка');
  assert.match(info.describe(p).source, /сверен телефон или адрес/);
});
test('ошибка сети не превращает указанный сайт в отсутствующий', () => {
  const p = { site: 'https://example.ru', siteCheck: { status: 'unknown', date: '2026-11-27', url: 'https://example.ru' } };
  assert.equal(info.kind(p), 'own');
  assert.match(info.describe(p).detail, /не удалось/);
});
test('проверка старого URL не помечает новый сайт неработающим', () => {
  const p = { site: 'https://new.example.ru', siteCheck: { status: 'dead', date: '2026-11-27', url: 'https://old.example.ru' } };
  assert.equal(info.kind(p), 'own');
  assert.equal(info.describe(p).label, 'Сайт указан');
});
test('показывает дату, источник и устаревание успешной проверки', () => {
  const p = { site: 'https://example.ru', chk: { s: 'own', how: 'v', url: 'https://example.ru', d: '2026-10-01' }, siteCheck: { status: 'ok', date: '2026-10-02', url: 'https://example.ru' } };
  const result = info.describe(p, Date.parse('2026-11-27'));
  assert.equal(result.date, '2026-10-02');
  assert.equal(result.stale, true);
  assert.match(result.source, /ВКонтакте/);
  assert.equal(result.label, 'Сайт открывался');
});
test('подтверждённая неработающая ссылка и незавершённый поиск различаются', () => {
  const p = { site: 'https://example.ru', siteCheck: { status: 'dead', date: '2026-11-27', url: 'https://example.ru' } };
  assert.equal(info.kind(p), 'none');
  assert.equal(info.describe(p).label, 'Ссылка не работает');
  assert.equal(info.describe({ chk: { s: 'unknown', how: 'd' } }).label, 'Проверка не завершена');
});
test('некорректные и исполняемые URL не становятся ссылками сайта', () => {
  for (const url of ['javascript:alert(1)', 'data:text/html,test', 'https://user:pass@example.ru', 'не ссылка']) assert.equal(info.safeUrl(url), '');
});
test('ручной поиск включает категорию, название, город и адрес, но не контакты', () => {
  const url = new URL(info.searchUrl({ category: 'Барбершоп', name: 'Бритва', city: 'Казань', addr: 'Баумана, 25', phone: 'SECRET' }));
  assert.equal(url.searchParams.get('text'), 'Барбершоп Бритва Казань Баумана, 25 официальный сайт');
});
test('каталоги открываются с названием и адресом для ручной сверки', () => {
  const urls = info.directoryUrls({ name: 'Зёрна', city: 'Москва', addr: 'Тверская, 1', phone: 'SECRET' });
  assert.equal(new URL(urls.yandex).searchParams.get('text'), 'Зёрна Москва Тверская, 1');
  assert.match(decodeURIComponent(urls.gis), /Зёрна Москва Тверская, 1/);
  assert.doesNotMatch(urls.gis, /SECRET/);
});

test('подмешивание отчёта не переносит ошибку исходной ссылки на найденный сайт', () => {
  const fs = require('node:fs'), vm = require('node:vm');
  const source = fs.readFileSync(require('node:path').join(__dirname, '../app.js'), 'utf8');
  const start = source.indexOf('function applyChecks(m) {');
  const end = source.indexOf('let loading =', start);
  const p = { id: 'n1', site: 'https://taplink.cc/old' };
  const context = { places: new Map([['n1', p]]), leadCache: new WeakMap(), TochkaSiteInfo: info, siteKind: info.kind };
  vm.runInNewContext(source.slice(start, end), context);
  context.applyChecks({ n1: ['own', 'https://new.example.ru', '2026-11-27', 'd'], _links: { n1: ['dead', '2026-11-26', 'https://taplink.cc/old'] } });
  assert.equal(p.site, 'https://new.example.ru');
  assert.equal(info.kind(p), 'own');
  assert.equal(p.siteDead, '');
  context.applyChecks({ _links: { n1: ['ok', '2026-11-27', 'https://new.example.ru'] } });
  assert.equal(info.describe(p).label, 'Сайт открывался');
});

test('сайт из известного ВК заменяет неработающую ссылку OSM у того же филиала', () => {
  const fs = require('node:fs'), vm = require('node:vm');
  const source = fs.readFileSync(require('node:path').join(__dirname, '../app.js'), 'utf8');
  const start = source.indexOf('function applyChecks(m) {');
  const end = source.indexOf('let loading =', start);
  const p = { id: 'n1', site: 'https://old.example.ru/' };
  const context = { places: new Map([['n1', p]]), leadCache: new WeakMap(), TochkaSiteInfo: info, siteKind: info.kind };
  vm.runInNewContext(source.slice(start, end), context);
  context.applyChecks({ n1: ['own', 'https://new.example.ru/branch', '2026-12-01', 'v'],
    _links: { n1: ['dead', '2026-11-17', 'https://old.example.ru/'] } });
  assert.equal(p.site, 'https://new.example.ru/branch');
  assert.match(info.describe(p).source, /ВКонтакте/);
  assert.equal(info.kind(p), 'own');
});
