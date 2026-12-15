/* Общий отбор для админского режима и демонстрации. */
(function (root) {
  'use strict';

  function hasPlatform(place, platform) {
    const value = platform === 'vk' ? place?.vk : place?.inst;
    if (typeof value === 'string' && value.trim()) return true; // «*» означает защищённую ссылку
    return !!root.TochkaSocialLinks?.parse(place?.site, platform);
  }

  function matches(place, assessment, socialMode = 'both') {
    if (!place || place.mine || !assessment || assessment.kind === 'own' || assessment.score < 70) return false;
    const vk = hasPlatform(place, 'vk');
    const instagram = hasPlatform(place, 'instagram');
    return socialMode === 'either' ? vk || instagram : vk && instagram;
  }

  const api = { hasPlatform, matches };
  root.TochkaAdminLeads = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(globalThis);
