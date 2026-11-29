const test = require('node:test');
const assert = require('node:assert/strict');
const { normalize, score } = require('../search.js');

const category = { name: 'Кофейня', syn: ['кофе', 'cafe'] };
const first = { name: 'Зёрна', addr: 'ул. Тверская, 12', city: 'Москва', cat: 'cafe', phone: '+7 900 123-45-67' };
const second = { name: 'Кофе на Садовой', addr: 'Садовая, 4', city: 'Москва', cat: 'cafe' };

test('слова категории и улицы должны совпасть у одного заведения', () => {
  assert.ok(score(first, category, 'кофейня тверская') > 0);
  assert.equal(score(second, category, 'кофейня тверская'), 0);
});

test('точное название выше совпадения только по категории', () => {
  assert.ok(score({ name: 'Кофейня', addr: '', city: '' }, category, 'кофейня') > score(first, category, 'кофейня'));
});

test('поиск понимает ё, разделители, часть слова и одну опечатку', () => {
  assert.equal(normalize('  ЗЁРНА, Тверская! '), 'зерна тверская');
  assert.ok(score(first, category, 'зерна-тверская') > 0);
  assert.ok(score(first, category, 'тверскя') > 0);
  assert.ok(score(first, category, 'коф') > 0);
});

test('слова «улица» и «дом» не мешают найти адрес без этих слов', () => {
  assert.ok(score(first, category, 'улица Тверская дом 12') > 0);
  assert.ok(score({ name: 'Зёрна', addr: 'Тверская, 12' }, category, 'ул. Тверская, д. 12') > 0);
});

test('контактные данные не участвуют в открытом поиске', () => {
  assert.equal(score(first, category, '900 123 45'), 0);
});
