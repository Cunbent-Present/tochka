/* Безопасные ссылки на профиль и диалог по проверенному имени аккаунта. */
(function (root) {
  'use strict';
  const hosts = {
    vk: new Set(['vk.com', 'www.vk.com', 'm.vk.com', 'vk.me']),
    instagram: new Set(['instagram.com', 'www.instagram.com', 'm.instagram.com', 'ig.me'])
  };
  const reserved = {
    vk: new Set(['feed', 'im', 'video', 'wall', 'away.php', 'search', 'settings']),
    instagram: new Set(['p', 'reel', 'reels', 'stories', 'direct', 'explore', 'accounts', 'about'])
  };
  function parse(value, platform) {
    if (!hosts[platform]) return null;
    const raw = String(value || '').trim().split(/[;,\s]+/).find(Boolean) || '';
    if (!raw) return null;
    let name = raw.replace(/^@/, '');
    if (/^https?:\/\//i.test(name) || /^(?:www\.|m\.)?(?:vk\.com|vk\.me|instagram\.com|ig\.me)\//i.test(name)) {
      let url;
      try { url = new URL(/^https?:\/\//i.test(name) ? name : 'https://' + name); } catch { return null; }
      if (!hosts[platform].has(url.hostname.toLowerCase()) || url.username || url.password) return null;
      const parts = url.pathname.split('/').filter(Boolean);
      if (url.hostname === 'ig.me' && platform === 'instagram' && parts[0] === 'm') parts.shift();
      if (parts.length !== 1) return null;
      name = parts[0];
    }
    const valid = platform === 'instagram' ? /^[a-z\d._]{1,30}$/i : /^[a-z\d_.-]{3,64}$/i;
    if (!valid.test(name) || reserved[platform].has(name.toLowerCase())) return null;
    return platform === 'vk'
      ? { profile: `https://vk.com/${name}`, chat: `https://vk.me/${name}` }
      : { profile: `https://www.instagram.com/${name}/`, chat: `https://ig.me/m/${name}` };
  }
  root.TochkaSocialLinks = { parse };
  if (typeof module !== 'undefined' && module.exports) module.exports = { parse };
})(globalThis);
