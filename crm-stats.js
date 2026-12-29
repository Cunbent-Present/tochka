/* Статистика по уникальным заведениям и отдельным ручным заметкам. */
(function (root) {
  'use strict';
  const order = ['new', 'sent', 'ignore', 'reply', 'no', 'deal'];
  function contactedIds(notes) {
    const ids = new Set();
    for (const note of notes || []) {
      if (note?.pid != null && order.indexOf(note.s) > 0) ids.add(String(note.pid));
    }
    return ids;
  }
  function counts(notes) {
    const clients = new Map();
    (notes || []).forEach((note, index) => {
      const key = note?.pid ? `place:${note.pid}` : `note:${note?.d ?? index}`;
      const status = order.includes(note?.s) ? note.s : 'new';
      const old = clients.get(key) || 'new';
      if (order.indexOf(status) > order.indexOf(old)) clients.set(key, status);
      else if (!clients.has(key)) clients.set(key, old);
    });
    const statuses = Object.fromEntries(order.map(status => [status, 0]));
    for (const status of clients.values()) statuses[status]++;
    const contacted = clients.size - statuses.new;
    const answered = statuses.reply + statuses.no + statuses.deal;
    return { total: clients.size, contacted, answered, deals: statuses.deal, statuses,
      responseRate: contacted ? Math.round(answered / contacted * 100) : 0,
      agreementRate: answered ? Math.round(statuses.deal / answered * 100) : 0 };
  }
  function dealTotals(notes) {
    const amounts = new Map();
    (notes || []).forEach((note, index) => {
      if (note?.s !== 'deal') return;
      const amount = Number(note.dealAmount);
      if (!Number.isSafeInteger(amount) || amount <= 0) return;
      const key = note.pid ? `place:${note.pid}` : `note:${note.d ?? index}`;
      // Заметки хранятся от новых к старым; берём последнюю запись о сделке.
      if (!amounts.has(key)) amounts.set(key, amount);
    });
    return { amount: [...amounts.values()].reduce((sum, value) => sum + value, 0), recorded: amounts.size };
  }
  root.TochkaCrmStats = { counts, dealTotals, contactedIds };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.TochkaCrmStats;
})(globalThis);
