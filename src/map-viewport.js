/* Set the application to the usable browser viewport before Leaflet starts.
   No scroll lock changes or global gesture cancellation. */
(function() {
  'use strict';
  var root = document.documentElement;
  var pending = 0;
  var previous = '';
  var rotationTimers = [];
  var rotating = false;
  function sync() {
    pending = 0;
    var visual = window.visualViewport;
    // Do not resize the map beneath accessibility/browser page zoom.
    if (visual && Number.isFinite(visual.scale) && Math.abs(visual.scale - 1) >= .02 && previous && !rotating) return;
    var v = DndMapUiGeometry.viewport(window.innerWidth, window.innerHeight,
      root.clientWidth, root.clientHeight, visual);
    if (!v.width || !v.height) return;
    var key = [v.width,v.height,v.left,v.top].join(',');
    if (key === previous) return;
    previous = key;
    root.style.setProperty('--app-viewport-width', v.width+'px');
    root.style.setProperty('--app-viewport-height', v.height+'px');
    root.style.setProperty('--app-viewport-left', v.left+'px');
    root.style.setProperty('--app-viewport-top', v.top+'px');
    if (typeof window.syncCelestialLightClip === 'function') window.syncCelestialLightClip();
    if (typeof window.scheduleMapViewportResize === 'function') window.scheduleMapViewportResize();
  }
  function queue() {
    if (!pending) pending = requestAnimationFrame(sync);
  }
  sync();
  window.addEventListener('resize', queue, {passive:true});
  function orientationChanged() {
    rotating = true;
    rotationTimers.forEach(clearTimeout);
    queue();
    // Android may update innerHeight, CSS media queries and VisualViewport
    // in separate frames. Reconcile through the short rotation transition.
    rotationTimers = [80, 200, 400, 700].map(function(delay) {
      return setTimeout(function() {
        queue();
        if (typeof window.scheduleMapViewportResize === 'function') window.scheduleMapViewportResize();
        if (delay === 700) rotating = false;
      }, delay);
    });
  }
  window.addEventListener('orientationchange', orientationChanged, {passive:true});
  if (window.screen && screen.orientation && screen.orientation.addEventListener) {
    screen.orientation.addEventListener('change', orientationChanged);
  }
  window.addEventListener('pageshow', queue);
  window.addEventListener('load', queue, {once:true});
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', queue, {passive:true});
    window.visualViewport.addEventListener('scroll', queue, {passive:true});
  }
})();
