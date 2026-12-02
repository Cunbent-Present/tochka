const test = require('node:test');
const assert = require('node:assert/strict');
const { parse } = require('../social-links.js');

test('строит отдельные ссылки на профиль и переписку', () => {
  assert.deepEqual(parse('https://www.instagram.com/mira.studio/?igsh=example', 'instagram'), {
    profile: 'https://www.instagram.com/mira.studio/', chat: 'https://ig.me/m/mira.studio'
  });
  assert.deepEqual(parse('@mira_studio', 'vk'), {
    profile: 'https://vk.com/mira_studio', chat: 'https://vk.me/mira_studio'
  });
});
test('не превращает пост, внешний домен или исполняемый URL в диалог', () => {
  for (const value of ['https://instagram.com/p/abc', 'https://instagram.com.evil.test/mira', 'javascript:alert(1)', 'https://vk.com/away.php']) {
    assert.equal(parse(value, value.includes('vk.com') ? 'vk' : 'instagram'), null);
  }
});
