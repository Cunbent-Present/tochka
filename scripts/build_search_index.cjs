#!/usr/bin/env node
'use strict';
// Публичный индекс содержит только название, адрес, координаты и категорию.
// Контакты из региональных файлов сюда никогда не копируются.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const normalize = value => String(value || '').normalize('NFKC').toLowerCase()
  .replace(/ё/g, 'е').replace(/[^a-zа-я0-9]+/gi, ' ').trim().replace(/\s+/g, ' ');

function category(t) {
  const name = normalize(t.name);
  if (t.shop === 'bakery') return 'bakery';
  if (t.amenity === 'restaurant') return 'restaurant';
  if (t.amenity === 'veterinary') return 'vet';
  if (t.shop === 'pet') return 'pet';
  if (t.shop === 'florist') return 'flowers';
  if (t.amenity === 'cafe') return 'cafe';
  if (t.shop === 'tattoo') return 'tattoo';
  if (t.shop === 'massage' || t.amenity === 'spa' || t.leisure === 'spa' || t.amenity === 'massage') return 'spa';
  if (t.shop === 'hairdresser') return t.male === 'yes' && t.female !== 'yes' ||
    /барбер|barber/.test(name) || t.hairdresser === 'barber' ? 'barber' : 'beauty';
  if (t.shop === 'beauty') {
    const beauty = normalize(t.beauty);
    if (/nails|manicure|маникюр|ногт|nail/.test(beauty + ' ' + name)) return 'nails';
    if (/eyelash|brow|lash|бров|ресниц/.test(beauty + ' ' + name)) return 'brows';
    if (/tattoo/.test(beauty)) return 'tattoo';
    if (/spa|massage/.test(beauty)) return 'spa';
  }
  return 'beauty';
}

function build(dataDir) {
  const indexPath = path.join(dataDir, 'index.json');
  const index = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
  const places = [], seen = new Set(), cities = new Map();
  function addCity(name, lat, lon, region, weight = 1, fixed = false) {
    if (!name || !Number.isFinite(lat) || !Number.isFinite(lon)) return;
    const key = normalize(name) + ':' + (region || '');
    const old = cities.get(key);
    if (fixed || !old) cities.set(key, { name, lat: lat * weight, lon: lon * weight, region, weight, fixed });
    else if (!old.fixed) { old.lat += lat * weight; old.lon += lon * weight; old.weight += weight; }
  }
  function addFile(slug, region) {
    const file = path.join(dataDir, slug + '.json');
    if (!fs.existsSync(file)) throw new Error(`Missing data file: ${file}`);
    for (const row of JSON.parse(fs.readFileSync(file, 'utf8'))) {
      if (!Array.isArray(row) || row.length < 4 || seen.has(row[0])) continue;
      const [id, lat, lon, tags] = row;
      if (!tags?.name || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
      seen.add(id);
      const city = String(tags['addr:city'] || '').trim();
      const address = [tags['addr:street'], tags['addr:housenumber']].filter(Boolean).join(', ');
      places.push([id, tags.name, lat, lon, city, address, slug, category(tags)]);
      if (city) addCity(city, lat, lon, region);
    }
  }
  // Региональные файлы главные; старые городские добавляют только недостающие заведения.
  for (const r of [...(index.regions || [])].filter(r => r.count).sort((a, b) => a.slug.localeCompare(b.slug)))
    addFile(r.slug, r.name);
  for (const c of index.cities || []) {
    if (c.count) addFile(c.slug, '');
    addCity(c.name, c.lat, c.lon, '', 1, true);
  }
  places.sort((a, b) => a[0].localeCompare(b[0]));
  const cityRows = [...cities.values()].map(c => [c.name,
    Math.round(c.lat / c.weight * 1e5) / 1e5,
    Math.round(c.lon / c.weight * 1e5) / 1e5, c.region, c.weight]);
  cityRows.sort((a, b) => normalize(a[0]).localeCompare(normalize(b[0])) || a[3].localeCompare(b[3]));
  const content = JSON.stringify({ version: 1, places, cities: cityRows }) + '\n';
  const version = crypto.createHash('sha256').update(content).digest('hex').slice(0, 16);
  fs.writeFileSync(path.join(dataDir, 'search-index.json'), content);
  index.searchVersion = version;
  fs.writeFileSync(indexPath, JSON.stringify(index) + '\n');
  return { version, places: places.length, cities: cityRows.length, bytes: Buffer.byteLength(content) };
}

if (require.main === module) {
  const dataDir = path.resolve(process.argv[2] || path.join(__dirname, '..', 'data'));
  console.log(build(dataDir));
}
module.exports = { build, category };
