/* Поиск по открытым данным заведений. Контакты и платные поля не индексируются. */
(function (root) {
  'use strict';

  const normalize = value => String(value ?? '').normalize('NFKC').toLowerCase()
    .replace(/ё/g, 'е').replace(/[^a-zа-я0-9]+/gi, ' ').trim().replace(/\s+/g, ' ');
  const words = value => normalize(value).split(' ').filter(Boolean);
  const cache = new WeakMap();

  function oneEdit(a, b) {
    if (Math.abs(a.length - b.length) > 1) return false;
    let i = 0, j = 0, edits = 0;
    while (i < a.length && j < b.length) {
      if (a[i] === b[j]) { i++; j++; continue; }
      if (++edits > 1) return false;
      if (a.length >= b.length) i++;
      if (b.length >= a.length) j++;
    }
    return edits + (a.length - i) + (b.length - j) <= 1;
  }

  function indexFor(place, category) {
    let index = cache.get(place);
    if (index) return index;
    const fields = [
      [place.name, 100], [place.addr, 65], [place.city, 50],
      [place.operator, 40], [category?.name, 55],
      ...(category?.syn || []).map(s => [s, 50])
    ];
    index = {
      name: normalize(place.name),
      addr: normalize(place.addr),
      fields: fields.map(([value, weight]) => ({ words: words(value), weight }))
    };
    cache.set(place, index);
    return index;
  }

  function wordScore(term, candidate, weight) {
    if (candidate === term) return weight;
    if (term.length >= 2 && candidate.startsWith(term)) return weight * .76;
    if (term.length >= 3 && candidate.includes(term)) return weight * .48;
    if (term.length >= 5 && oneEdit(term, candidate)) return weight * .28;
    return 0;
  }

  function score(place, category, query) {
    const q = normalize(query);
    if (!q) return 0;
    const index = indexFor(place, category);
    let total = 0;
    const rawTerms = q.split(' ');
    // Служебные слова адреса часто отсутствуют в OSM, хотя сама улица указана.
    const terms = rawTerms.length > 1 ? rawTerms.filter(t => !['ул', 'улица', 'дом', 'д'].includes(t)) : rawTerms;
    for (const term of terms) {
      let best = 0;
      for (const field of index.fields)
        for (const candidate of field.words)
          best = Math.max(best, wordScore(term, candidate, field.weight));
      if (!best) return 0; // каждое слово запроса должно совпасть
      total += best;
    }
    if (index.name === q) total += 180;
    else if (index.name.includes(q)) total += 90;
    if (index.addr.includes(q)) total += 35;
    return total;
  }

  const api = { normalize, score };
  root.TochkaSearch = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(globalThis);
