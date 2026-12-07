/* Equal discrete zoom levels; pinch gestures still use Leaflet's zoomSnap=0. */
var DndMapZoom = (function() {
  'use strict';
  function steps(min, max) {
    return Math.max(1, Math.ceil(Math.max(0, max-min)-1e-8));
  }
  function stepSize(min, max) {
    return Math.max(0, max-min)/steps(min,max);
  }
  function target(current, min, max, direction, count) {
    var step = stepSize(min,max);
    if (!step || !direction) return Math.max(min, Math.min(max, current));
    var total = steps(min,max);
    var index = Math.round((current-min)/step);
    var next = Math.max(0, Math.min(total, index + Math.sign(direction)*Math.max(1, Math.floor(count || 1))));
    return next === 0 ? min : next === total ? max : min + next*step;
  }
  function install(map,L) {
    var busy = false, activeTarget = null, pending = null, frame = 0;
    function syncStep() {
      map.options.zoomDelta = stepSize(map.getMinZoom(), map.getMaxZoom()) || 1;
    }
    function flush() {
      frame = 0;
      if (busy || !pending) return;
      var next = pending;
      pending = null;
      var z = Math.max(map.getMinZoom(), Math.min(map.getMaxZoom(), next.zoom));
      if (Math.abs(z-map.getZoom()) < 1e-8) return;
      busy = true;
      activeTarget = z;
      if (next.anchor) map.setZoomAround(next.anchor, z, {animate:true});
      else map.setZoom(z, {animate:true});
    }
    function request(direction, count, anchor) {
      var base = pending ? pending.zoom : activeTarget !== null ? activeTarget : map.getZoom();
      var z = target(base, map.getMinZoom(), map.getMaxZoom(), direction, count);
      if (Math.abs(z-base) < 1e-8) return;
      pending = {zoom:z, anchor:anchor || null};
      if (!busy && !frame) flush();
    }
    map.on('zoomstart', function() { busy = true; });
    map.on('zoomend', function() {
      busy = false;
      activeTarget = null;
      if (pending && !frame) frame = requestAnimationFrame(flush);
    });
    map.on('zoomlevelschange', function() {
      pending = null;
      syncStep();
    });
    syncStep();

    var Control = L.Control.Zoom.extend({
      _zoomIn: function(e) {
        if (!this._disabled) request(1, e && e.shiftKey ? 3 : 1);
      },
      _zoomOut: function(e) {
        if (!this._disabled) request(-1, e && e.shiftKey ? 3 : 1);
      }
    });
    map.zoomControl = new Control().addTo(map);

    var remainder = 0, lastWheel = 0;
    var element = map.getContainer();
    element.addEventListener('wheel', function(e) {
      if (e.target && e.target.closest && e.target.closest('input, textarea, select, [contenteditable="true"], .leaflet-popup')) return;
      var delta = L.DomEvent.getWheelDelta(e);
      if (!delta || !Number.isFinite(delta)) return;
      e.preventDefault();
      var now = performance.now(), direction = Math.sign(delta), count = 0;
      if (now-lastWheel > 220 || (remainder && Math.sign(remainder) !== direction)) remainder = 0;
      lastWheel = now;
      // A regular wheel notch is one step. High-resolution wheels/trackpads
      // accumulate small deltas, rather than producing tiny zoom changes.
      if (e.deltaMode !== 0 || (!e.ctrlKey && Math.abs(e.deltaY) >= 40)) {
        remainder = 0;
        count = 1;
      } else {
        remainder += delta;
        count = Math.min(3, Math.floor(Math.abs(remainder)/35));
        remainder -= direction*count*35;
      }
      if (count) request(direction, count, map.mouseEventToContainerPoint(e));
    }, {passive:false});
  }
  return {steps:steps, stepSize:stepSize, target:target, install:install};
})();
if (typeof module !== 'undefined' && module.exports) module.exports = DndMapZoom;
