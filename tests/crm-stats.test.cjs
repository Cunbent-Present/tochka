const test = require('node:test');
const assert = require('node:assert/strict');
const { counts } = require('../crm-stats.js');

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
