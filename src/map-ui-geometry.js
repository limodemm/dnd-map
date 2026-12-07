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
  return {place:place};
})();
if (typeof module !== 'undefined' && module.exports) module.exports = DndMapUiGeometry;
