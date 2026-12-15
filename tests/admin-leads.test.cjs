const test = require('node:test');
const assert = require('node:assert/strict');
require('../social-links.js');
const leads = require('../admin-leads.js');

test('admin filter requires a high score, no own site, and both social profiles by default', () => {
  const high = { score: 85, kind: 'none' };
  assert.equal(leads.matches({ vk: '*', inst: '*' }, high), true);
  assert.equal(leads.matches({ vk: '*', inst: '' }, high), false);
  assert.equal(leads.matches({ vk: '*', inst: '*' }, { score: 69, kind: 'none' }), false);
  assert.equal(leads.matches({ vk: '*', inst: '*' }, { score: 90, kind: 'own' }), false);
  assert.equal(leads.matches({ vk: '*', inst: '*', mine: true }, high), false);
});

test('optional mode accepts either platform and recognizes a social site link', () => {
  const high = { score: 75, kind: 'social' };
  assert.equal(leads.matches({ vk: '*', inst: '' }, high, 'either'), true);
  assert.equal(leads.matches({ vk: '', inst: '*' }, high, 'either'), true);
  assert.equal(leads.matches({ vk: '*', site: 'https://instagram.com/atelier.nika/' }, high), true);
  assert.equal(leads.matches({ vk: '', inst: '' }, high, 'either'), false);
});
