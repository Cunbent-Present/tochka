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
  const SITE_LABELS = ['Нет данных о сайте', 'Сайт указан', 'Сайт открывался', 'Ссылка не работает',
    'Страница в соцсети', 'Страница в каталоге', 'Онлайн-запись / мини-страница',
    'Сайт пока не подтверждён', 'Проверка не завершена', 'Есть сайт бренда или оператора', 'Сайт-визитка', 'Сайт сети'];

  function prepare(payload, categories) {
    if (![1, 2, 3].includes(payload?.version) || !Array.isArray(payload.places) || !Array.isArray(payload.cities))
      throw new Error('Неверный формат поискового индекса');
    const places = payload.places.map(([id, name, lat, lon, city, addr, slug, cat, siteCode, contactFlag]) => {
      const category = categories[cat] || categories.beauty;
      const street = addr.split(',')[0].trim();
      return { id, name, lat, lon, city, addr, slug, cat,
        street, streetKey: normalize(street), addressKey: normalize([city, addr].join(' ')),
        siteCode: payload.version >= 2 ? siteCode : -1,
        siteStatus: payload.version >= 2 ? SITE_LABELS[siteCode] || SITE_LABELS[0] : 'Статус сайта уточняется',
        hasContact: payload.version >= 3 ? contactFlag === 1 : null,
        haystack: normalize([name, city, addr, category.name, ...(category.syn || [])].join(' ')) };
    });
    const cities = payload.cities.map(([name, lat, lon, region, count]) => ({
      name, lat, lon, region, count, key: normalize(name)
    }));
    const cityCells = new Map();
    for (const city of cities) {
      const key = `${Math.floor(city.lat)}:${Math.floor(city.lon)}`;
      if (!cityCells.has(key)) cityCells.set(key, []);
      cityCells.get(key).push(city);
    }
    return { places, cities, cityCells, version: payload.version };
  }

  function eligible(index, place, filters = {}) {
    if (filters.excludeIds?.has(String(place.id))) return false;
    if (filters.category && filters.category !== 'all' && place.cat !== filters.category) return false;
    if (filters.noSite && [1, 2, 10, 11].includes(place.siteCode)) return false;
    if (filters.hasContact && place.hasContact !== true) return false;
    const city = normalize(filters.city);
    if (city) {
      const placeCity = place.city || nearestCity(index, place.lat, place.lon, 30)?.name || '';
      if (!normalize(placeCity).includes(city)) return false;
    }
    return true;
  }

  function matchPlaces(index, query, categories, scorer, center, filters = {}) {
    const rawTerms = normalize(query).split(' ').filter(Boolean);
    const terms = rawTerms.length > 1
      ? rawTerms.filter(term => !['ул', 'улица', 'дом', 'д'].includes(term))
      : rawTerms;
    if (!terms.length) return [];
    const results = [];
    const exact = new Set();
    for (const p of index.places) {
      if (!terms.every(term => p.haystack.includes(term))) continue;
      if (!eligible(index, p, filters)) continue;
      exact.add(p);
      const score = scorer(p, categories[p.cat] || categories.beauty, query);
      if (score > 0) results.push({ place: p, score,
        km: center ? distance(center.lat, center.lon, p.lat, p.lon) : Infinity });
    }
    // Широкий поиск с опечаткой дорог на телефоне: запускаем его, лишь когда точных результатов почти нет.
    if (results.length < 3 && terms.some(term => term.length >= 5)) {
      for (const p of index.places) {
        if (exact.has(p)) continue;
        if (!terms.every(term => {
          if (p.haystack.includes(term)) return true;
          if (term.length < 5) return false;
          const edge = term.length >= 7 ? 3 : 2;
          return p.haystack.includes(term.slice(0, edge)) || p.haystack.includes(term.slice(-edge));
        })) continue;
        if (!eligible(index, p, filters)) continue;
        const score = scorer(p, categories[p.cat] || categories.beauty, query);
        if (score > 0) results.push({ place: p, score,
          km: center ? distance(center.lat, center.lon, p.lat, p.lon) : Infinity });
      }
    }
    results.sort((a, b) => b.score - a.score || a.km - b.km || a.place.name.localeCompare(b.place.name, 'ru'));
    return results;
  }

  function suggestPlaces(index, query, categories, scorer, center, limit = 10, filters = {}) {
    return matchPlaces(index, query, categories, scorer, center, filters)
      .slice(0, limit).map(result => result.place);
  }

  function suggestCities(index, query, limit = 8) {
    const q = normalize(query);
    if (!q) return [];
    return index.cities.filter(c => c.key.includes(q))
      .sort((a, b) => (b.key === q) - (a.key === q) ||
        b.key.startsWith(q) - a.key.startsWith(q) || b.count - a.count)
      .slice(0, limit);
  }

  function suggestAddresses(index, query, center, limit = 4, filters = {}) {
    const q = normalize(query);
    if (q.length < 3) return [];
    const withHouse = /\d/.test(q);
    const found = new Map();
    for (const p of index.places) {
      if (!p.addr) continue;
      const address = withHouse ? p.addr : p.street;
      const addressKey = withHouse ? p.addressKey : p.streetKey;
      if (!addressKey.includes(q) && !p.addressKey.includes(q)) continue;
      if (!eligible(index, p, filters)) continue;
      const city = p.city || nearestCity(index, p.lat, p.lon, 30)?.name || '';
      const key = addressKey + ':' + (normalize(city) || p.slug);
      const km = center ? distance(center.lat, center.lon, p.lat, p.lon) : Infinity;
      const old = found.get(key);
      if (old) { old.count++; if (km < old.km) { old.lat = p.lat; old.lon = p.lon; old.km = km; } }
      else found.set(key, { address, city, slug: p.slug, lat: p.lat, lon: p.lon, km, count: 1 });
    }
    return [...found.values()].sort((a, b) =>
      Number(normalize(b.address) === q) - Number(normalize(a.address) === q) ||
      a.km - b.km || b.count - a.count).slice(0, limit);
  }

  function searchResults(index, query, categories, scorer, center, filters = {}, limit = 12) {
    const q = normalize(query);
    if (q.length < 2) return { results: [], totalPlaces: 0 };
    const cities = suggestCities(index, q, 4).filter(city => !filters.city || city.key.includes(normalize(filters.city)))
      .map(city => ({ type: 'city', city,
      rank: city.key === q ? 1000 : city.key.startsWith(q) ? 650 : 250 }));
    const matched = q.length >= 3 ? matchPlaces(index, q, categories, scorer, center, filters) : [];
    const places = matched.slice(0, limit).map(({ place, score }) => ({ type: 'place', place, rank: score + 100 }));
    const addresses = suggestAddresses(index, q, center, 4, filters).map(address => ({ type: 'address', address,
      rank: normalize(address.address) === q ? 500 : normalize(address.address).startsWith(q) ? 330 : 180 }));
    const results = [...cities, ...places, ...addresses]
      .sort((a, b) => b.rank - a.rank)
      .slice(0, limit);
    return { results, totalPlaces: matched.length };
  }

  function suggestResults(index, query, categories, scorer, center, limit = 12) {
    return searchResults(index, query, categories, scorer, center, {}, limit).results;
  }

  function nearestCity(index, lat, lon, maxKm = 20) {
    let found = null, best = maxKm;
    let candidates = index.cities;
    if (index.cityCells && maxKm <= 40) {
      candidates = [];
      for (let y = Math.floor(lat) - 1; y <= Math.floor(lat) + 1; y++)
        for (let x = Math.floor(lon) - 2; x <= Math.floor(lon) + 2; x++)
          candidates.push(...(index.cityCells.get(`${y}:${x}`) || []));
    }
    for (const city of candidates) {
      const km = distance(lat, lon, city.lat, city.lon);
      if (km < best) { best = km; found = city; }
    }
    return found;
  }

  const api = { prepare, suggestPlaces, suggestCities, suggestAddresses, suggestResults, searchResults, nearestCity, SITE_LABELS };
  root.TochkaGlobalSearch = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(globalThis);
