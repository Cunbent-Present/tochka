const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function fixture({ failOptional = false } = {}) {
  const handlers = {};
  const buckets = new Map();
  const urls = request => typeof request === 'string' ? request : request.url;
  const cache = name => {
    if (!buckets.has(name)) buckets.set(name, new Map());
    const bucket = buckets.get(name);
    return {
      match: async request => bucket.get(urls(request)),
      put: async (request, response) => { bucket.set(urls(request), response); },
      keys: async () => [...bucket.keys()].map(url => ({ url })),
      delete: async request => bucket.delete(urls(request)),
      addAll: async () => {},
      add: async () => { if (failOptional) throw new Error('CDN unavailable'); }
    };
  };
  const caches = {
    open: async name => cache(name),
    keys: async () => [...buckets.keys()],
    delete: async name => buckets.delete(name),
    match: async request => {
      for (const name of buckets.keys()) {
        const found = await cache(name).match(request);
        if (found) return found;
      }
    }
  };
  let network = 0;
  const context = {
    URL, Promise, caches,
    location: { origin: 'https://tochka-klient.ru' },
    self: {
      registration: { scope: 'https://tochka-klient.ru/' },
      clients: { claim: async () => {} },
      skipWaiting: async () => {},
      addEventListener: (name, handler) => { handlers[name] = handler; }
    },
    fetch: async request => {
      network++;
      return { ok: true, value: network, clone() { return { ...this }; } };
    }
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'sw.js'), 'utf8'), context);
  async function request(url) {
    let result;
    const waits = [];
    handlers.fetch({ request: { url, method: 'GET' },
      respondWith: promise => { result = promise; }, waitUntil: promise => waits.push(promise) });
    const response = await result;
    await Promise.all(waits);
    return response;
  }
  return { handlers, buckets, caches, request, get network() { return network; } };
}

test('a versioned region is fetched once, and a new version replaces the old one', async () => {
  const f = fixture();
  const base = 'https://tochka-klient.ru/data/ru-mow.json?v=';
  assert.equal((await f.request(base + '1')).value, 1);
  assert.equal((await f.request(base + '1')).value, 1);
  assert.equal(f.network, 1);
  assert.equal((await f.request(base + '2')).value, 2);
  assert.deepEqual([...f.buckets.get('tochka-data-v1').keys()], [base + '2']);
});

test('regional cache keeps at most 16 files; the index stays network first', async () => {
  const f = fixture();
  for (let i = 0; i < 18; i++) await f.request(`https://tochka-klient.ru/data/ru-${i}.json?v=1`);
  assert.equal(f.buckets.get('tochka-data-v1').size, 16);
  await f.request('https://tochka-klient.ru/data/index.json');
  await f.request('https://tochka-klient.ru/data/index.json');
  assert.equal(f.network, 20);
});

test('activation preserves unrelated caches and removes old application shells', async () => {
  const f = fixture();
  await f.caches.open('other-app');
  await f.caches.open('tochka-v39-site-info');
  await f.caches.open('tochka-data-v1');
  let done;
  f.handlers.activate({ waitUntil: promise => { done = promise; } });
  await done;
  assert.deepEqual(await f.caches.keys(), ['other-app', 'tochka-data-v1']);
});

test('an unavailable optional resource does not block service worker installation', async () => {
  const f = fixture({ failOptional: true });
  let done;
  f.handlers.install({ waitUntil: promise => { done = promise; } });
  await assert.doesNotReject(done);
});
