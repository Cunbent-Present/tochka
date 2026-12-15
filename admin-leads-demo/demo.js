const examples = [
  { name: 'Студия Листва', city: 'Москва', cat: 'Маникюр', vk: '*', inst: '*', assessment: { score: 90, kind: 'none' } },
  { name: 'Барберская Атлас', city: 'Казань', cat: 'Барбершоп', vk: '*', inst: '*', assessment: { score: 85, kind: 'social' } },
  { name: 'Пекарня Тёплый хлеб', city: 'Санкт-Петербург', cat: 'Пекарня', vk: '*', inst: '', assessment: { score: 80, kind: 'none' } },
  { name: 'Цветочная Сезон', city: 'Екатеринбург', cat: 'Цветы', vk: '', inst: '*', assessment: { score: 78, kind: 'none' } },
  { name: 'СПА Лаванда', city: 'Самара', cat: 'СПА', vk: '*', inst: '*', assessment: { score: 62, kind: 'none' } },
  { name: 'Кафе Север', city: 'Новосибирск', cat: 'Кафе', vk: '*', inst: '*', assessment: { score: 95, kind: 'own' } }
];
let enabled = false, socialMode = 'both';
const escapeHtml = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
function render() {
  const rows = (enabled ? examples.filter(p => TochkaAdminLeads.matches(p, p.assessment, socialMode)) : examples)
    .sort((a, b) => b.assessment.score - a.assessment.score);
  document.querySelector('#toggle').setAttribute('aria-checked', String(enabled));
  document.querySelector('#modeState').textContent = enabled ? 'Включено' : 'Выключено';
  document.querySelectorAll('[data-social]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.social === socialMode)));
  document.querySelector('#listTitle').textContent = enabled ? 'Подходящие клиенты' : 'Все примеры';
  document.querySelector('#listHint').textContent = enabled ? 'Сначала высокая оценка потенциала · ссылки требуют проверки' : 'Включите режим, чтобы отобрать подходящие заведения.';
  document.querySelector('#count').textContent = rows.length;
  document.querySelector('#cards').innerHTML = rows.length ? rows.map(p => `<article class="card"><span class="score">${p.assessment.score}/100</span><span class="eyebrow">${escapeHtml(p.cat)}</span><h3>${escapeHtml(p.name)}</h3><p>${escapeHtml(p.city)}</p><div class="badges">${p.vk ? '<span>VK указан</span>' : ''}${p.inst ? '<span>Instagram указан</span>' : ''}<span class="site">${p.assessment.kind === 'own' ? 'Сайт указан' : 'Сайт не подтверждён'}</span></div></article>`).join('') : '<div class="empty">Подходящих примеров нет. Выберите «Любая из двух».</div>';
}
document.querySelector('#toggle').onclick = () => { enabled = !enabled; render(); };
document.querySelectorAll('[data-social]').forEach(button => button.onclick = () => { socialMode = button.dataset.social; render(); });
render();
