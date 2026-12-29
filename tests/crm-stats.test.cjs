const test = require('node:test');
const assert = require('node:assert/strict');
const { counts, dealTotals, contactedIds } = require('../crm-stats.js');

test('контакт учитывается по идентификатору заведения, черновики и личные заметки не мешают', () => {
  const notes = ['sent', 'reply', 'ignore', 'deal', 'no', 'new'].map((s, pid) => ({ pid, s }));
  notes.push({ pid: '1', s: 'new', mailDraft: true }, { pid: '2', s: 'sent' },
    { pid: '6', s: 'new', mailDraft: true }, { s: 'sent' }, { pid: '7' });
  assert.deepEqual([...contactedIds(notes)], ['0', '1', '2', '3', '4']);
  notes[1].s = 'new';
  assert.equal(contactedIds(notes).has('1'), false);
});

test('успех считается по уникальным заведениям, а отказ считается ответом', () => {
  const notes = [
    { pid: 'a', s: 'sent' }, { pid: 'a', s: 'reply' },
    { pid: 'b', s: 'deal' }, { pid: 'b', s: 'sent' },
    { pid: 'c', s: 'no' }, { pid: 'd', s: 'ignore' },
    { pid: 'e', s: 'new' }
  ];
  assert.deepEqual(counts(notes), {
    total: 5, contacted: 4, answered: 3, deals: 1,
    statuses: { new: 1, sent: 0, ignore: 1, reply: 1, no: 1, deal: 1 },
    responseRate: 75, agreementRate: 33
  });
});

test('ручные заметки без заведения остаются отдельными клиентами', () => {
  assert.deepEqual(counts([{ d: 1, s: 'sent' }, { d: 2, s: 'deal' }]).total, 2);
  assert.equal(counts([]).responseRate, 0);
});

test('сумма сделок учитывает только договорённости и не удваивает заведение', () => {
  assert.deepEqual(dealTotals([
    { pid: 'a', s: 'deal', dealAmount: 12000 },
    { pid: 'a', s: 'deal', dealAmount: 12000 },
    { pid: 'b', s: 'deal', dealAmount: 5000 },
    { pid: 'c', s: 'sent', dealAmount: 9000 },
    { d: 4, s: 'deal', dealAmount: -5 },
    { d: 5, s: 'deal', dealAmount: 'abc' }
  ]), { amount: 17000, recorded: 2 });
});
