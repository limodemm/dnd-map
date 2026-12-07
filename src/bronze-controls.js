/* Visual feedback only. Capturing click sees the enabled zoom button
   before Leaflet updates its disabled state at either zoom limit. */
(function() {
  'use strict';
  var timers = new WeakMap();
  document.addEventListener('click', function(event) {
    var target = event.target;
    if (!target || !target.closest) return;
    var button = target.closest('#map .leaflet-control-zoom-in, #map .leaflet-control-zoom-out');
    if (!button || button.classList.contains('leaflet-disabled') ||
        button.getAttribute('aria-disabled') === 'true') return;
    clearTimeout(timers.get(button));
    button.classList.remove('dnd-zoom-pulse');
    void button.offsetWidth;
    button.classList.add('dnd-zoom-pulse');
    timers.set(button,setTimeout(function() {
      button.classList.remove('dnd-zoom-pulse');
      timers.delete(button);
    },310));
  },true);
})();
