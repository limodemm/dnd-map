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
    // During rotation the layout and visual viewport may briefly report
    // opposite orientations. Do not mix the width of one with the height
    // of the other to produce an artificial square viewport.
    var baseWidth = minimum([innerWidth, clientWidth]);
    var baseHeight = minimum([innerHeight, clientHeight]);
    if (innerWidth > 0 && innerHeight > 0 && clientWidth > 0 && clientHeight > 0 &&
        (innerWidth > innerHeight) !== (clientWidth > clientHeight)) {
      baseWidth = innerWidth; baseHeight = innerHeight;
    }
    var usableVisual = normalScale && visual.width > 0 && visual.height > 0 &&
      (visual.width > visual.height) === (baseWidth > baseHeight);
    return {
      width: minimum([baseWidth, usableVisual ? visual.width : 0]),
      height: minimum([baseHeight, usableVisual ? visual.height : 0]),
      left: usableVisual && Number.isFinite(visual.offsetLeft) ? Math.max(0, visual.offsetLeft) : 0,
      top: usableVisual && Number.isFinite(visual.offsetTop) ? Math.max(0, visual.offsetTop) : 0
    };
  }
  function resizedView(previous, min, max, mapCenter) {
    var zoom = previous.overview ? min : Math.max(min, Math.min(max, previous.zoom));
    return {zoom:zoom, center:previous.overview || zoom <= min + 1e-6 ? mapCenter : previous.center};
  }
  // Width is in untransformed panel CSS pixels, with symmetric clearance.
  function jointWidth(frameLeft, frameRight, panelLeft, panelRight, panelHeight, scale, corner) {
    if (!(scale > 0) || !(panelHeight > 0)) return 0;
    var space = Math.min(panelLeft-frameLeft-corner, frameRight-panelRight-corner);
    var desired = Math.min(panelHeight*.92, 82*scale);
    var visible = Math.min(space, desired);
    return visible >= 12 ? Math.floor(visible/scale) : 0;
  }
  return {place:place, viewport:viewport, resizedView:resizedView, jointWidth:jointWidth};
})();
if (typeof module !== 'undefined' && module.exports) module.exports = DndMapUiGeometry;
