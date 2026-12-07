/* Select source resolution from actual, fractional map scale, not Leaflet's
   rounded tile zoom. Each successive native level doubles source pixels. */
var DndMapTileQuality = (function() {
  'use strict';
  function level(zoom, pixelRatio, desktop) {
    var ratio = Math.max(1, Math.min(3, Number(pixelRatio) || 1));
    // Modest oversampling on desktop to preserve small cartographic lettering.
    var bias = desktop ? 0.35 : 0;
    return Math.max(-2, Math.min(0, Math.ceil(zoom + Math.log2(ratio) + bias - 1e-8)));
  }
  return {level:level};
})();
if (typeof module !== 'undefined' && module.exports) module.exports = DndMapTileQuality;
