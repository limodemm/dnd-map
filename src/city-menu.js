
(function() {
  const overlay = document.getElementById('city-menu-overlay');
  const title = document.getElementById('city-menu-title');
  const content = document.getElementById('city-menu-content');
  const tabs = Array.from(document.querySelectorAll('.city-menu-tab'));
  if (!overlay) return;

  let currentCityId = null;
  let activeTab = 'map';

  function setActiveTab(tab) {
    activeTab = tab;
    tabs.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.cityTab === tab)));
    // Пока подключаем только каркас: содержимое разделов будет добавлено отдельно.
    content.replaceChildren();
  }

  window.openCityMenu = function(area) {
    if (!area) return;
    currentCityId = area.id == null ? null : String(area.id);
    const cityName = area.name || area.title || area.label ||
      ((area.type === 'city' ? 'Город' : area.type === 'village' ? 'Деревня' : 'Поселение') + ' · ' + String(area.id || '').slice(-6));
    title.textContent = cityName;
    setActiveTab('map');
    overlay.classList.add('is-open');
    overlay.setAttribute('aria-hidden', 'false');
    document.body.style.overflow = 'hidden';
  };

  window.closeCityMenu = function() {
    overlay.classList.remove('is-open');
    overlay.setAttribute('aria-hidden', 'true');
    document.body.style.overflow = '';
    currentCityId = null;
  };

  tabs.forEach(button => button.addEventListener('click', function() {
    setActiveTab(button.dataset.cityTab);
  }));
  document.getElementById('city-menu-close').addEventListener('click', window.closeCityMenu);
  document.addEventListener('keydown', function(event) {
    if (event.key === 'Escape' && overlay.classList.contains('is-open')) window.closeCityMenu();
  });
})();
