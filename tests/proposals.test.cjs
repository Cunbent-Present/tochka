const test = require('node:test');
const assert = require('node:assert/strict');
const { compose, category } = require('../proposals.js');

test('Два разных предложения для каждой сферы без утверждений об отсутствии сайта', () => {
  const ideas = new Set();
  for (const cat of 'beauty barber nails brows tattoo spa cafe restaurant bakery flowers pet vet'.split(' ')) {
    for (const variant of [0, 1]) {
      const { text, idea, subject } = compose({ cat, name: '«Луна»', city: 'Казань', email: 'a@example.org' }, variant);
      assert.ok(text.includes(idea));
      assert.match(subject, /«Луна» \(Казань\)/);
      assert.doesNotMatch(text, /нет сайта|не наш[её]л|example.org|undefined|««/i);
      ideas.add(idea);
    }
  }
  assert.equal(ideas.size, 24);
});
test('Сайт сети, отдельный сайт и недействующая ссылка', () => {
  const p = { name: 'Pho’n’Roll', cat: 'restaurant', site: 'https://phonroll.ru/', addr: 'Лесная, 8' };
  assert.match(compose(p).text, /для сайта «Pho’n’Roll»/);
  p.chk = { how: 'b', url: p.site, s: 'own' };
  assert.match(compose(p).text, /Лесная, 8.*сайт сети/);
  p.siteCheck = { status: 'dead', url: p.site };
  assert.doesNotMatch(compose(p).text, /сайт сети|для сайта|не работает/);
  p.site = 'example.org';
  assert.match(compose(p).text, /для сайта/);
});
test('Учитывает соцсеть и ссылки на сервисы без выдуманных функций', () => {
  const text = site => compose({ name: 'Астра', cat: 'flowers', site }).text;
  assert.match(text('vk.com/example'), /соцсет/);
  assert.match(text('n123.yclients.com/a'), /yclients.com/);
  assert.match(text('taplink.cc/example'), /taplink.cc/);
  assert.doesNotMatch(text('taplink.cc/example'), /запис/);
});
test('Детейлинг и неизвестная сфера получают свои варианты', () => {
  assert.equal(category({ name: 'FORMA Detailing' }), 'detailing');
  assert.match(compose({ name: 'Детейлинг' }).text, /полировки/);
  assert.match(compose({ cat: 'unknown' }).text, /заявку/);
});
