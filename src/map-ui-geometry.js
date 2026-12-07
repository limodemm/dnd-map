/* UI placement follows visible image and the existing 13px outer frame. */
var DndMapUiGeometry = (function() {
  'use strict';
  function place(left, top, bottom, mapBottom, viewportBottom, zoomWidth) {
    var gap = 10, rim = 13;
    var outside = left - rim - gap - zoomWidth;
    return {
      zoomLeft: Math.round(outside >= 0 ? outside : left + gap),
      zoomTop: Math.round(top + gap),
      panelBottom: Math.max(0, Math.round(viewportBottom - (mapBottom - bottom + rim)))
    };
  }
  // Use the smallest reliable browser-reported visible dimensions.
  // Ignore page-pinch scaling: Leaflet owns the map's own pinch gesture.
  function viewport(innerWidth, innerHeight, clientWidth, clientHeight, visual) {
    var normalScale = visual && (!Number.isFinite(visual.scale) || Math.abs(visual.scale - 1) < .02);
    function minimum(values) {
      var valid = values.filter(function(v) { return Number.isFinite(v) && v > 0; });
      return valid.length ? Math.floor(Math.min.apply(Math, valid)) : 0;
    }
    return {
      width: minimum([innerWidth, clientWidth, normalScale ? visual.width : 0]),
      height: minimum([innerHeight, clientHeight, normalScale ? visual.height : 0]),
      left: normalScale && Number.isFinite(visual.offsetLeft) ? Math.max(0, visual.offsetLeft) : 0,
      top: normalScale && Number.isFinite(visual.offsetTop) ? Math.max(0, visual.offsetTop) : 0
    };
  }
  return {place:place, viewport:viewport};
})();
if (typeof module !== 'undefined' && module.exports) module.exports = DndMapUiGeometry;
