/* Visual feedback only. Start on pointer down, not just click, because
   mobile browsers can delay/suppress click during Leaflet's handling. */
(function() {
  'use strict';
  var timers = new WeakMap();
  function pulse(event) {
    var target = event.target;
    if (!target || !target.closest) return;
    var button = target.closest('#map .leaflet-control-zoom-in, #map .leaflet-control-zoom-out');
    if (!button || button.classList.contains('leaflet-disabled') ||
        button.getAttribute('aria-disabled') === 'true') return;
    if (typeof event.button === 'number' && event.button !== 0) return;
    clearTimeout(timers.get(button));
    button.classList.remove('dnd-zoom-pulse');
    void button.offsetWidth;
    button.classList.add('dnd-zoom-pulse');
    timers.set(button,setTimeout(function() {
      button.classList.remove('dnd-zoom-pulse');
      timers.delete(button);
    },350));
  }
  if ('PointerEvent' in window) {
    document.addEventListener('pointerdown', pulse, true);
  } else {
    document.addEventListener('touchstart', pulse, {capture:true, passive:true});
    document.addEventListener('mousedown', pulse, true);
  }
  // Also supports keyboard activation and restarts the pulse on release/click.
  document.addEventListener('click', pulse, true);
})();
