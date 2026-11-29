/* Локальный поиск по публичному индексу всей собранной базы. */
(function (root) {
  'use strict';
  const normalize = value => String(value ?? '').normalize('NFKC').toLowerCase()
    .replace(/ё/g, 'е').replace(/[^a-zа-я0-9]+/gi, ' ').trim().replace(/\s+/g, ' ');
  const distance = (a, b, c, d) => {
    const rad = Math.PI / 180;
    const x = (d - b) * Math.cos((a + c) * rad / 2);
    const y = c - a;
    return Math.hypot(x, y) * 111.2;
  };

  function prepare(payload, categories) {
    if (payload?.version !== 1 || !Array.isArray(payload.places) || !Array.isArray(payload.cities))
      throw new Error('Неверный формат поискового индекса');
    const places = payload.places.map(([id, name, lat, lon, city, addr, slug, cat]) => {
      const category = categories[cat] || categories.beauty;
      return { id, name, lat, lon, city, addr, slug, cat,
        haystack: normalize([name, city, addr, category.name, ...(category.syn || [])].join(' ')) };
    });
    const cities = payload.cities.map(([name, lat, lon, region, count]) => ({
      name, lat, lon, region, count, key: normalize(name)
    }));
    return { places, cities };
  }

  function suggestPlaces(index, query, categories, scorer, center, limit = 10) {
    const rawTerms = normalize(query).split(' ').filter(Boolean);
    const terms = rawTerms.length > 1
      ? rawTerms.filter(term => !['ул', 'улица', 'дом', 'д'].includes(term))
      : rawTerms;
    if (!terms.length) return [];
    const results = [];
    const exact = new Set();
    for (const p of index.places) {
      if (!terms.every(term => p.haystack.includes(term))) continue;
      exact.add(p);
      const score = scorer(p, categories[p.cat] || categories.beauty, query);
      if (score > 0) results.push({ place: p, score,
        km: center ? distance(center.lat, center.lon, p.lat, p.lon) : Infinity });
    }
    // Основной поиск умеет терпеть одну опечатку; широкий проход нужен лишь при малом числе точных совпадений.
    if (results.length < limit && terms.some(term => term.length >= 5)) {
      for (const p of index.places) {
        if (exact.has(p)) continue;
        const score = scorer(p, categories[p.cat] || categories.beauty, query);
        if (score > 0) results.push({ place: p, score,
          km: center ? distance(center.lat, center.lon, p.lat, p.lon) : Infinity });
      }
    }
    results.sort((a, b) => b.score - a.score || a.km - b.km || a.place.name.localeCompare(b.place.name, 'ru'));
    return results.slice(0, limit).map(result => result.place);
  }

  function suggestCities(index, query, limit = 8) {
    const q = normalize(query);
    if (!q) return [];
    return index.cities.filter(c => c.key.includes(q))
      .sort((a, b) => (b.key === q) - (a.key === q) ||
        b.key.startsWith(q) - a.key.startsWith(q) || b.count - a.count)
      .slice(0, limit);
  }

  function nearestCity(index, lat, lon, maxKm = 20) {
    let found = null, best = maxKm;
    for (const city of index.cities) {
      const km = distance(lat, lon, city.lat, city.lon);
      if (km < best) { best = km; found = city; }
    }
    return found;
  }

  const api = { prepare, suggestPlaces, suggestCities, nearestCity };
  root.TochkaGlobalSearch = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(globalThis);
