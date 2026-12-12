

var currentLatLng = null;
var editId = null;
var popupJustClosed = false;
var settlementJustDrew = false;
window.settlementDrawingActive = false;
var icons = {
  camp: L.icon({
    iconUrl: 'camp.png',
    iconSize: [60, 60],
    iconAnchor: [30, 60],
    popupAnchor: [0, -50]
  }),

  cave: L.icon({
    iconUrl: 'cave.png',
    iconSize: [60, 60],
    iconAnchor: [30, 60],
    popupAnchor: [0, -50]
  }),

  note: L.icon({
    iconUrl: 'note.png',
    iconSize: [60, 60],
    iconAnchor: [30, 60],
    popupAnchor: [0, -50]
  }),

  interest: L.icon({
    iconUrl: 'interest.png',
    iconSize: [60, 60],
    iconAnchor: [30, 60],
    popupAnchor: [0, -50]
  }),

  quest: L.icon({
    iconUrl: 'quest.png',
    iconSize: [60, 60],
    iconAnchor: [30, 60],
    popupAnchor: [0, -50]
  })
};

// Исходные пиксельные координаты карты неизменны (CRS.Simple).
var width = 7016;
var height = 4960;
var bounds = [[0,0], [height, width]];
var mapNativeZoom = 0;
var mapOverviewEpsilon = 1e-6;

function getMapOverviewZoom(size) {
  if (!size || size.x <= 0 || size.y <= 0) return null;
  return Math.min(mapNativeZoom, Math.log2(Math.min(size.x / width, size.y / height)));
}

var map = L.map('map', {
  crs: L.CRS.Simple,
  minZoom: -16,
  maxZoom: mapNativeZoom,
  // Масштаб пальцами остаётся непрерывным, а кнопки и колесо
  // имеют собственную, более высокую чувствительность.
  zoomSnap: 0,
  zoomDelta: 1,
  zoomControl: false,
  scrollWheelZoom: false,
  trackResize: false,
  maxBounds: bounds,
  maxBoundsViscosity: 1.0,
  attributionControl: false,
});

// V58.1: progressive map layers. Coarse and intermediate tiles stay visible
// under the fine detail, including during panning and zoom transitions.
var mapTilesRoot = 'assets/map-tiles-v1';
var imageUrl = 'map.jpg';
var mapUsesOriginal = false;
var overlay = L.imageOverlay(mapTilesRoot + '/overview.webp', bounds, {
  pane: 'tilePane', zIndex: 1, interactive: false
});
var mapTileLayers = [];
var mapDetailLayer = null;

// Cache only the versioned static map graphics, never Firebase or application code.
if ('serviceWorker' in navigator && window.isSecureContext) {
  navigator.serviceWorker.register('./map-tile-cache-sw.js', {scope:'./'})
    .catch(function(error) { console.warn('Map tile cache unavailable:', error); });
}

function addMapDetailTiles() {
  if (mapTileLayers.length || mapUsesOriginal) return;
  // Detail selection uses actual fractional zoom and current device pixel ratio.
  var connection = navigator.connection;
  var limited = Boolean(connection && (connection.saveData ||
    /^(slow-2g|2g)$/.test(connection.effectiveType || ''))) ||
    Boolean(navigator.deviceMemory && navigator.deviceMemory <= 2);
  var lastCenter = map.project(map.getCenter(), 0);
  var lastMove = performance.now();
  var ahead = L.point(0,0);
  var zooming = false;
  function resetAhead() {
    ahead = L.point(0,0);
    lastCenter = map.project(map.getCenter(), 0);
    lastMove = performance.now();
  }
  map.on('zoomstart', function() { zooming = true; resetAhead(); });
  map.on('zoomend', function() { zooming = false; resetAhead(); });
  map.on('moveend', resetAhead);
  map.on('move', function() {
    if (zooming || limited) return;
    var current = map.project(map.getCenter(), 0);
    var now = performance.now(), elapsed = Math.max(1, now-lastMove);
    var delta = current.subtract(lastCenter).multiplyBy(map.getZoomScale(map.getZoom(),0));
    if (elapsed > 350) { resetAhead(); return; }
    if (Math.abs(delta.x)+Math.abs(delta.y) >= 4) {
      ahead = L.point(Math.abs(delta.x)/elapsed > 0.18 ? Math.sign(delta.x) : 0,
        Math.abs(delta.y)/elapsed > 0.18 ? Math.sign(delta.y) : 0);
      lastCenter = current;
      lastMove = now;
    }
  });

  var BufferedMapLayer = L.TileLayer.extend({
    getTileUrl: function(coords) {
      return mapTilesRoot + '/' + coords.z + '/' +
        coords.x + '_' + (-coords.y - 1) + '.webp';
    },
    // Leaflet normally loads only tiles intersecting the viewport.
    // Request an extra tile on each side so panning reveals ready pixels.
    _getTiledPixelBounds: function(center) {
      var pixelBounds = L.GridLayer.prototype._getTiledPixelBounds.call(this, center);
      var padding = this.getTileSize();
      var forwardMin = L.point(ahead.x < 0 ? padding.x : 0, ahead.y < 0 ? padding.y : 0);
      var forwardMax = L.point(ahead.x > 0 ? padding.x : 0, ahead.y > 0 ? padding.y : 0);
      return L.bounds(pixelBounds.min.subtract(padding).subtract(forwardMin),
        pixelBounds.max.add(padding).add(forwardMax));
    }
  });

  function createLevel(nativeZoom, zIndex, preload) {
    var Layer = preload ? BufferedMapLayer : L.TileLayer.extend({
      getTileUrl: BufferedMapLayer.prototype.getTileUrl
    });
    var layer = new Layer('', {
      tileSize: 512,
      minZoom: -16,
      maxZoom: mapNativeZoom,
      minNativeZoom: nativeZoom,
      maxNativeZoom: nativeZoom,
      bounds: L.latLngBounds(bounds),
      noWrap: true,
      keepBuffer: preload && !limited ? 2 : 1,
      updateWhenIdle: false,
      updateWhenZooming: true,
      updateInterval: limited ? 120 : 80,
      className: 'dnd-map-detail',
      zIndex: zIndex,
      attribution: ''
    });
    mapTileLayers.push(layer);
    return layer;
  }

  // All three layers keep their fixed native coordinates. Attach only the
  // detail levels needed for the real screen scale. Lower levels stay under
  // sharper tiles while they decode; no rounded minZoom gating.
  var coarse = createLevel(-2, 2, false);
  var medium = createLevel(-1, 3, true);
  mapDetailLayer = createLevel(0, 4, true);
  var desktopAtStart = !window.matchMedia('(pointer: coarse)').matches;
  var startup = desktopAtStart;
  var startupTarget = null;
  var startTimer = 0;
  var startFrame = 0;
  var mapElement = map.getContainer();
  var levels = [coarse, medium, mapDetailLayer];
  function finishStartup() {
    startup = false;
    clearTimeout(startTimer);
    if (startFrame) cancelAnimationFrame(startFrame);
    startFrame = 0;
    mapElement.classList.remove('dnd-sharp-start');
  }
  function checkStartup() {
    if (!startup || !startupTarget || !map.hasLayer(startupTarget) ||
        startupTarget.isLoading() || startupTarget._dndTileError) return;
    var container = startupTarget.getContainer();
    if (!container || !container.querySelector('.leaflet-tile-loaded')) return;
    if (startFrame) cancelAnimationFrame(startFrame);
    startFrame = requestAnimationFrame(function() {
      startFrame = 0;
      if (startup && startupTarget && map.hasLayer(startupTarget) &&
          !startupTarget.isLoading() && !startupTarget._dndTileError) finishStartup();
    });
  }
  levels.forEach(function(layer) {
    layer.on('loading', function() { layer._dndTileError = false; });
    layer.on('tileerror', function() { layer._dndTileError = true; });
    layer.on('load', checkStartup);
  });
  if (startup) {
    mapElement.classList.add('dnd-sharp-start');
    // Never leave a blank map indefinitely on a failed or slow connection.
    startTimer = setTimeout(finishStartup, 9000);
    overlay.once('error', finishStartup);
  }
  function ensureLayer(layer) {
    if (!map.hasLayer(layer)) layer.addTo(map);
  }
  function syncDetailLevels() {
    if (mapUsesOriginal) { finishStartup(); return; }
    var desktop = !window.matchMedia('(pointer: coarse)').matches;
    var desired = DndMapTileQuality.level(map.getZoom(), window.devicePixelRatio, desktop);
    startupTarget = levels[desired + 2];
    // On desktop first load, request the actual sharp layer FIRST.
    // Lower levels are kept underneath, not presented as the final first view.
    if (startup) ensureLayer(startupTarget);
    ensureLayer(coarse);
    if (desired >= -1) ensureLayer(medium);
    if (desired >= 0) ensureLayer(mapDetailLayer);
    if (desired < 0 && map.hasLayer(mapDetailLayer)) map.removeLayer(mapDetailLayer);
    if (desired < -1 && map.hasLayer(medium)) map.removeLayer(medium);
    checkStartup();
  }
  syncDetailLevels();
  // Reconcile initial layout after browser load/bfcache restore and resize.
  // Never simulate a user zoom or mutate party coordinates.
  function reconcileViewport() {
    requestAnimationFrame(function() {
      if (mapUsesOriginal) return;
      var actual = L.point(mapElement.clientWidth, mapElement.clientHeight);
      if (!actual.equals(map.getSize())) scheduleMapViewportResize();
      else syncDetailLevels();
    });
  }
  map.on('zoomend resize', syncDetailLevels);
  window.addEventListener('load', reconcileViewport, {once:true});
  window.addEventListener('pageshow', reconcileViewport);
  window.addEventListener('resize', reconcileViewport, {passive:true});
  if (window.visualViewport) window.visualViewport.addEventListener('resize', reconcileViewport, {passive:true});
  reconcileViewport();
}

overlay.on('error', function() {
  if (mapUsesOriginal) return;
  mapUsesOriginal = true;
  mapTileLayers.forEach(function(layer) { if (map.hasLayer(layer)) map.removeLayer(layer); });
  mapTileLayers = [];
  mapDetailLayer = null;
  overlay.setUrl(imageUrl);
});
overlay.addTo(map);
var mapOverviewZoom = getMapOverviewZoom(map.getSize());
if (mapOverviewZoom !== null) map.setMinZoom(mapOverviewZoom);
map.setView(L.latLngBounds(bounds).getCenter(), mapOverviewZoom === null ? -16 : mapOverviewZoom, { animate: false });
addMapDetailTiles();
DndMapZoom.install(map, L);

function isMapOverview() {
  return map.getZoom() <= map.getMinZoom() + mapOverviewEpsilon;
}

// Сохраняем детализацию и центр при изменении viewport, а в режиме обзора
// вписываем карту целиком заново. Координаты маркеров и маршрутов не меняются.
var mapResizeFrame = 0;
var resizingMapViewport = false;
var appliedMapSize = map.getSize();
var stableMapView = {overview:isMapOverview(), zoom:map.getZoom(), center:map.getCenter()};
function rememberStableMapView() {
  var element = map.getContainer();
  // Ignore move events caused by Leaflet's bounds correction while the
  // container is between its old and new dimensions.
  if (resizingMapViewport || !appliedMapSize.equals(L.point(element.clientWidth, element.clientHeight))) return;
  stableMapView = {overview:isMapOverview(), zoom:map.getZoom(), center:map.getCenter()};
}
map.on('moveend zoomend', rememberStableMapView);
function scheduleMapViewportResize() {
  if (mapResizeFrame) return;
  mapResizeFrame = requestAnimationFrame(function() {
    mapResizeFrame = 0;
    var element = map.getContainer();
    var nextSize = L.point(element.clientWidth, element.clientHeight);
    var nextMin = getMapOverviewZoom(nextSize);
    if (nextMin === null || nextSize.equals(appliedMapSize)) return;
    var previous = stableMapView;
    var view = DndMapUiGeometry.resizedView(previous, nextMin, mapNativeZoom, L.latLngBounds(bounds).getCenter());
    resizingMapViewport = true;
    try {
      map.invalidateSize({pan:false, animate:false});
      map.setMinZoom(nextMin);
      // Reset the map pane origin even when the fractional zoom did not
      // change. An animated pan from a stale origin misplaces the overview.
      map.setView(view.center, view.zoom, {animate:false, reset:true});
      appliedMapSize = map.getSize();
    } finally {
      resizingMapViewport = false;
    }
    rememberStableMapView();
    updateFrame();
  });
}

if (typeof ResizeObserver !== 'undefined') {
  var mapResizeObserver = new ResizeObserver(scheduleMapViewportResize);
  mapResizeObserver.observe(map.getContainer());
}
window.addEventListener('resize', scheduleMapViewportResize, { passive: true });
if (window.visualViewport) {
  window.visualViewport.addEventListener('resize', scheduleMapViewportResize, { passive: true });
}

// Освещение остаётся привязанным к экрану внутри окна карты,
// но его видимая область обрезается точно по фактическим границам map.jpg.
(function bindCelestialLightToMapImageFrame() {
  const light = document.getElementById("celestial-light");
  const mapElement = map.getContainer();
  if (!light || !mapElement) return;

  let clipFrame = 0;
  let trackingFrame = 0;
  let trackingStartedAt = 0;
  let lastRect = null;
  let stableFrames = 0;
  const applyClip = function() {
    const image = overlay && overlay._image;
    if (!image || !image.isConnected) return;

    const mapRect = mapElement.getBoundingClientRect();
    const wrapper = document.getElementById("map-wrapper");
    const wrapperRect = wrapper ? wrapper.getBoundingClientRect() : mapRect;
    const imageRect = image.getBoundingClientRect();
    const width = mapRect.width;
    const height = mapRect.height;
    const left = Math.max(0, Math.min(width, imageRect.left - mapRect.left));
    const top = Math.max(0, Math.min(height, imageRect.top - mapRect.top));
    const right = Math.max(0, Math.min(width, mapRect.right - imageRect.right));
    const bottom = Math.max(0, Math.min(height, mapRect.bottom - imageRect.bottom));

    // Рамка следует за видимой частью карты, а не обрезается по краям
    // пустого контейнера. Часы остаются на верхнем крае этой же области.
    const frameLeft = mapRect.left + left - wrapperRect.left;
    const frameTop = mapRect.top + top - wrapperRect.top;
    const frameRight = wrapperRect.right - (mapRect.right - right);
    const frameBottom = wrapperRect.bottom - (mapRect.bottom - bottom);
    if (wrapper) {
      wrapper.style.setProperty("--map-frame-inset",
        `${frameTop - 9}px ${frameRight - 9}px ${frameBottom - 9}px ${frameLeft - 9}px`);
      wrapper.style.setProperty("--map-clock-top", `${frameTop}px`);
      wrapper.style.setProperty("--map-clock-left", `${(frameLeft + wrapperRect.width - frameRight) / 2}px`);
    }
    mapElement.style.setProperty("--map-image-inset", `${top}px ${right}px ${bottom}px ${left}px`);
    // Use the very same visible image/frame geometry for the interface.
    // The outer decorative map frame extends 9px beyond the image.
    const zoomControl = map.zoomControl && map.zoomControl.getContainer();
    const zoomWidth = zoomControl ? zoomControl.offsetWidth : 36;
    const placement = DndMapUiGeometry.place(left, top, bottom, mapRect.bottom,
      document.body.getBoundingClientRect().bottom, zoomWidth);
    mapElement.style.setProperty("--map-zoom-left", placement.zoomLeft + "px");
    mapElement.style.setProperty("--map-zoom-top", placement.zoomTop + "px");
    document.body.style.setProperty("--map-panel-bottom", placement.panelBottom + "px");


    if (imageRect.right <= mapRect.left || imageRect.left >= mapRect.right ||
        imageRect.bottom <= mapRect.top || imageRect.top >= mapRect.bottom) {
      const hiddenClip = "inset(50% 50% 50% 50%)";
      light.style.clipPath = hiddenClip;
      light.style.webkitClipPath = hiddenClip;
      mapElement.style.setProperty("--map-image-clip", hiddenClip);
      return;
    }

    const clip = `inset(${top}px ${right}px ${bottom}px ${left}px)`;
    light.style.clipPath = clip;
    light.style.webkitClipPath = clip;
    mapElement.style.setProperty("--map-image-clip", clip);
  };

  const syncClip = function(immediate = false) {
    if (immediate) {
      if (clipFrame) cancelAnimationFrame(clipFrame);
      clipFrame = 0;
      applyClip();
      return;
    }
    // Не пересоздаём запрос кадра на каждое событие move/zoom.
    // Пока анимация отслеживается, её собственный цикл обновляет обрезку.
    if (clipFrame || trackingFrame) return;
    clipFrame = requestAnimationFrame(function() {
      clipFrame = 0;
      if (!trackingFrame) applyClip();
    });
  };

  // Во время zoom Leaflet меняет transform изображения через CSS transition.
  // Событие zoomanim приходит только в начале перехода, поэтому на время
  // анимации отдельно считываем фактические границы изображения каждый кадр.
  const trackClipDuringZoom = function() {
    if (trackingFrame) cancelAnimationFrame(trackingFrame);
    trackingStartedAt = performance.now();
    lastRect = null;
    stableFrames = 0;

    const tick = function(now) {
      applyClip();

      const image = overlay && overlay._image;
      if (image && image.isConnected) {
        const r = image.getBoundingClientRect();
        const current = [r.left, r.top, r.right, r.bottom];
        if (lastRect && current.every((value, i) => Math.abs(value - lastRect[i]) < 0.15)) {
          stableFrames++;
        } else {
          stableFrames = 0;
        }
        lastRect = current;
      }

      const elapsed = now - trackingStartedAt;
      // Не прекращаем слежение слишком рано: CSS-переход может начаться
      // после zoomstart, а после zoomend браузеру нужен ещё кадр на фиксацию.
      if (elapsed < 700 || (stableFrames < 6 && elapsed < 2000)) {
        trackingFrame = requestAnimationFrame(tick);
      } else {
        trackingFrame = 0;
        applyClip();
      }
    };

    trackingFrame = requestAnimationFrame(tick);
  };

  window.syncCelestialLightClip = function() { syncClip(true); };
  map.on("move zoom resize viewreset", function() { syncClip(false); });
  map.on("zoomstart zoomanim", trackClipDuringZoom);
  map.on("zoomend", function() {
    syncClip(true);
    trackClipDuringZoom();
  });
  map.whenReady(function() { syncClip(true); });
  window.addEventListener("resize", function() { syncClip(false); }, { passive: true });
  if (window.visualViewport) {
    window.visualViewport.addEventListener("resize", function() { syncClip(false); }, {passive:true});
  }
})();

map.on('popupclose', function() {
  popupJustClosed = true;

  setTimeout(function() {
    popupJustClosed = false;
  }, 100);
});

function updateFrame() {
  var mapEl = document.getElementById('map');
  var wrapper = document.getElementById('map-wrapper');

  var overview = isMapOverview();
  wrapper.classList.toggle("zoomed", !overview);
  mapEl.classList.toggle("zoomed", !overview);
  // При рисовании областей нельзя включать перемещение карты даже после зума.
  if (overview || window.settlementDrawingActive) map.dragging.disable();
  else map.dragging.enable();
  // Пересчитываем обрезку света в том же проходе, что и рамку карты.
  if (typeof window.syncCelestialLightClip === "function") {
    window.syncCelestialLightClip();
  }
}

window.syncMapInteraction = updateFrame;
updateFrame();
map.on('zoomend', updateFrame);

// --- ЗАГРУЗКА СОХРАНЁННЫХ МЕТОК ---
// Личные метки: локальный список остаётся резервной копией и источником
// для однократного переноса в личное хранилище Firebase.
var savedMarkers = [], personalMarkerOwner=null, personalMarkersReady=false, markerPending=false, markerWrite=Promise.resolve(), markerWriteError=null, markerGeneration=0;
function markerCacheKey(uid){return "dnd-markers-v1:"+uid;}
function markerRead(uid){
  try{const x=JSON.parse(localStorage.getItem(markerCacheKey(uid))||"null");return x&&Array.isArray(x.markers)?x:null;}catch(e){return null;}
}
function markerCache(uid,markers,pending){
  try{localStorage.setItem(markerCacheKey(uid),JSON.stringify({markers,pending}));}catch(e){console.warn("Локальная копия меток недоступна",e);}
}
function showPersonalMarkers(markers){
  map.eachLayer(function(layer){if(layer instanceof L.Marker&&layer._customId!==undefined)map.removeLayer(layer);});
  savedMarkers=Array.isArray(markers)?markers:[];
  savedMarkers.forEach(addMarker);
}
window.beginPersonalMarkerSession=function(uid){
  if(personalMarkerOwner===uid)return;
  markerGeneration++;personalMarkerOwner=uid;personalMarkersReady=false;markerPending=false;markerWrite=Promise.resolve();markerWriteError=null;
  editId=null;closeForm();showPersonalMarkers([]);
};
window.getPersonalMarkerMigration=function(uid){
  if(uid!==personalMarkerOwner)return [];
  const own=markerRead(uid);
  if(own?.pending){
    if(confirm("Есть несохранённые личные метки этого UID. Восстановить их в пустом облаке?"))return own.markers;
    return [];
  }
  // Old unscoped cache has no verified owner. Never copy it silently.
  try{
    if(localStorage.getItem("dnd-legacy-markers-owner"))return [];
    const legacy=JSON.parse(localStorage.getItem("markers")||"[]");
    if(Array.isArray(legacy)&&legacy.length&&confirm("Найдены старые метки этого браузера. Они принадлежат твоему текущему UID? Перенести их в личное облако?")){
      localStorage.setItem("dnd-legacy-markers-owner",uid);markerCache(uid,legacy,true);return legacy;
    }
  }catch(e){}
  return [];
};
window.applyPersonalMarkers=function(markers,uid){
  if(uid!==personalMarkerOwner)return;
  const incoming=Array.isArray(markers)?markers:[];
  if(markerPending)return;
  const own=markerRead(uid);
  if(!personalMarkersReady&&own?.pending){
    // Preserve unsynced data separately before accepting the authoritative copy.
    try{localStorage.setItem(markerCacheKey(uid)+":recovery:"+Date.now(),JSON.stringify(own));}catch(e){alert("Не удалось сохранить отдельную резервную копию меток. Обновление остановлено.");return;}
    if(JSON.stringify(own.markers)!==JSON.stringify(incoming))alert("В браузере есть несохранённые метки. Они оставлены в отдельной локальной резервной копии; на карте показана облачная версия.");
  }
  personalMarkersReady=true;showPersonalMarkers(incoming);markerCache(uid,incoming,false);
};
function persistPersonalMarkers(){
  if(!personalMarkersReady||!personalMarkerOwner)return;
  const uid=personalMarkerOwner,generation=markerGeneration,snapshot=JSON.parse(JSON.stringify(savedMarkers));
  markerPending=true;markerCache(uid,snapshot,true);
  markerWrite=markerWrite.catch(()=>{}).then(async()=>{
    if(generation!==markerGeneration||uid!==personalMarkerOwner)return;
    try{
      if(typeof window.dndFirebase?.savePersonalMarkers!=="function")throw Error("Нет связи");
      await window.dndFirebase.savePersonalMarkers(snapshot);
      if(generation!==markerGeneration)return;
      markerWriteError=null;
      if(JSON.stringify(savedMarkers)===JSON.stringify(snapshot)){markerPending=false;markerCache(uid,snapshot,false);}
    }catch(error){
      if(generation!==markerGeneration)return;
      markerWriteError=error;console.error("Не удалось синхронизировать личные метки:",error);
      alert("Не удалось сохранить метки в облаке. Локальная копия для этого UID сохранена.");
    }
  });
}
window.flushPersonalMarkers=async function(){
  if(!personalMarkersReady||!personalMarkerOwner||window.dndFirebase?.uid!==personalMarkerOwner)throw Error("Личные метки ещё не загружены");
  await markerWrite;
  if(markerPending||markerWriteError)throw Error("Есть несохранённые метки. Сначала восстанови облачную синхронизацию.");
};
function markerPopup(data){
  const root=document.createElement("div");root.className="marker-popup";
  const title=document.createElement("div");title.className="marker-title";title.textContent=data.title||"";
  const desc=document.createElement("div");desc.className="marker-desc";desc.textContent=data.description||"";
  const buttons=document.createElement("div");buttons.className="marker-buttons";
  for(const [label,action] of [["✏️",editMarker],["🗑",deleteMarker]]){
    const button=document.createElement("button");button.type="button";button.textContent=label;button.addEventListener("click",()=>action(data.id));buttons.append(button);
  }
  root.append(title,desc,buttons);return root;
}
function addMarker(data) {
  var marker = L.marker(
  [data.lat, data.lng],
  { icon: icons[data.type || "note"] }
).addTo(map);

  marker.bindPopup(markerPopup(data));

  marker._customId = data.id;
}

// Геометрия города может быть доступна раньше, чем завершится инициализация
// слоя сухой кисти. Для обработки кликов используем её, если она уже готова,
// иначе безопасно проверяем исходный полигон города.
function getSettlementClickPolygon(area, extraPixels) {
  if (!area) return [];
  if (typeof window.getSettlementBrushErasePolygon === "function") {
    try {
      const polygon = window.getSettlementBrushErasePolygon(area, extraPixels || 0);
      if (Array.isArray(polygon) && polygon.length >= 3) return polygon;
    } catch (error) {
      console.warn("Не удалось получить визуальный контур города для клика:", error);
    }
  }
  return Array.isArray(area.points) ? area.points : [];
}

function isPointInsideSettlementClickPolygon(latlng, polygon) {
  if (!latlng || !Array.isArray(polygon) || polygon.length < 3) return false;
  if (typeof window.pointInSettlement === "function") {
    return window.pointInSettlement(latlng, polygon);
  }
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = Number(polygon[i].lng), yi = Number(polygon[i].lat);
    const xj = Number(polygon[j].lng), yj = Number(polygon[j].lat);
    const intersects = ((yi > latlng.lat) !== (yj > latlng.lat)) &&
      (latlng.lng < (xj - xi) * (latlng.lat - yi) / ((yj - yi) || 0.0000001) + xi);
    if (intersects) inside = !inside;
  }
  return inside;
}

// --- ДОБАВЛЕНИЕ МЕТКИ ПО КЛИКУ ---
// Открытие меню города откладывается, чтобы двойной клик успевал
// обработаться как команда начала нового маршрута из занятого города.
let pendingCityMenuOpenTimer = null;
function cancelPendingCityMenuOpen() {
  if (pendingCityMenuOpenTimer !== null) {
    clearTimeout(pendingCityMenuOpenTimer);
    pendingCityMenuOpenTimer = null;
  }
}

map.on('click', function(e) {
  // В режиме редактора клики по карте добавляют точки контура,
  // а не создают метки и не прокладывают маршрут.
  if (window.settlementContourEditorActive) {
    if (typeof window.handleSettlementContourEditorMapClick === 'function') {
      window.handleSettlementContourEditorMapClick(e.latlng);
    }
    return;
  }
  // Первый клик по занятому городу не открывает редактор, но временно
  // подавляет стандартный dblclick-zoom, чтобы второй клик мог обработаться
  // как команда открытия редактора.
  const pausedState = window.partyPlaybackState;
  const pausedIntermediateId = pausedState && pausedState.status === "paused" &&
    pausedState.intermediateSettlementReached && pausedState.intermediateSettlementId != null
      ? String(pausedState.intermediateSettlementId) : null;
  const pausedTerminal = typeof isTerminalSettlementPaused === "function" &&
    isTerminalSettlementPaused(pausedState);
  let pausedCityArea = pausedIntermediateId
    ? (window.settlementAreas || []).find(item => String(item.id) === pausedIntermediateId)
    : null;
  if (!pausedCityArea && pausedTerminal && typeof getTerminalDestinationSettlement === "function") {
    const terminalDestination = getTerminalDestinationSettlement();
    pausedCityArea = terminalDestination ? terminalDestination.area : null;
  }
  // Дополнительная страховка для конечного города: состояние паузы иногда
  // уже обновлено другим обработчиком, но маркер всё ещё скрыт в центре.
  // В таком случае определяем занятый город по фактической позиции маркера.
  if (!pausedCityArea && pausedState && pausedState.status === "paused" && window.partyMarker) {
    // После форсированного марша и разбития лагеря Firebase может не вернуть
    // флаг terminal/intermediate, а маркер при этом уже стоит в городе.
    // Определяем занятое поселение по фактической позиции независимо от opacity.
    const markerPosition = window.partyMarker.getLatLng();
    pausedCityArea = (window.settlementAreas || []).find(area =>
      isPointInsideSettlementClickPolygon(markerPosition, getSettlementClickPolygon(area, 4))
    ) || null;
  }
  // Пока прокладывается новый маршрут, клики должны доходить до
  // обработчика маршрута даже внутри города, из которого отряд выходит.
  // Иначе проверка занятого города перехватывает их раньше routeMode.
  if (!window.routeMode && pausedCityArea) {
    const cityPolygon = getSettlementClickPolygon(pausedCityArea, 4);
    if (isPointInsideSettlementClickPolygon(e.latlng, cityPolygon)) {
      if (map.doubleClickZoom) map.doubleClickZoom.disable();
      setTimeout(function() {
        if (!window.routeMode && map.doubleClickZoom) map.doubleClickZoom.enable();
      }, 500);
      // Одиночный клик открывает меню с небольшой задержкой. Если игрок
      // успевает сделать двойной клик, обработчик dblclick отменит таймер
      // и запустит маршрут из этого города вместо открытия меню.
      cancelPendingCityMenuOpen();
      if (typeof window.openCityMenu === "function") {
        const cityForMenu = pausedCityArea;
        pendingCityMenuOpenTimer = setTimeout(function() {
          pendingCityMenuOpenTimer = null;
          // Не открываем меню, если за время ожидания началась прокладка
          // маршрута или отряд покинул паузу в этом городе.
          if (!window.routeMode && window.partyPlaybackState &&
              window.partyPlaybackState.status === "paused") {
            window.openCityMenu(cityForMenu);
          }
        }, 350);
      }
      return;
    }
  }
  // Любой клик вне занятого города отменяет ожидающее открытие меню.
  cancelPendingCityMenuOpen();
  if (popupJustClosed || window.settlementDrawingActive || settlementJustDrew) return;

  if (window.routeMode) {
  window.handlePartyRouteClick(e.latlng);
  return;
}
  if (window.routePendingConfirmation) return;

  currentLatLng = e.latlng;
  editId = null;

  document.getElementById("form-title").innerText = "Новая метка";
  document.getElementById("marker-title").value = "";
  document.getElementById("marker-desc").value = "";

  document.getElementById("marker-form").style.display = "block";
});

function deleteMarker(id) {
  if(!personalMarkersReady)return;
  var confirmDelete = confirm("Удалить метку?");
  if (!confirmDelete) return;

  // удаляем из массива
  savedMarkers = savedMarkers.filter(m => m.id !== id);
  persistPersonalMarkers();

  // удаляем с карты БЕЗ перезагрузки
  map.eachLayer(function(layer) {
    if (layer instanceof L.Marker && layer._customId === id) {
      map.removeLayer(layer);
    }
  });
}

function editMarker(id) {
  if(!personalMarkersReady)return;
  var marker = savedMarkers.find(m => m.id === id);
  if (!marker) return;

  editId = id;
  currentLatLng = { lat: marker.lat, lng: marker.lng };

  document.getElementById("form-title").innerText = "Редактирование";
  document.getElementById("marker-title").value = marker.title;
  document.getElementById("marker-desc").value = marker.description;

  document.getElementById("marker-form").style.display = "block";
}

function closeForm() {
  document.getElementById("marker-form").style.display = "none";
}

function saveMarker() {
  if(!personalMarkersReady){alert("Дождись загрузки личных меток Firebase.");return;}
  var title = document.getElementById("marker-title").value;
  var desc = document.getElementById("marker-desc").value;
  var type = document.getElementById("marker-type").value;

  if (!title) return;

  if (editId) {
    var marker = savedMarkers.find(m => m.id === editId);
    if(!marker)return;
    marker.title = title;
    marker.description = desc;
    marker.type = type;

    // обновляем popup БЕЗ reload
    map.eachLayer(function(layer) {
      if (layer instanceof L.Marker && layer._customId === editId) {
        layer.setIcon(icons[type]);
        layer.setPopupContent(markerPopup(marker));
      }
    });

  } else {
    var newMarker = {
      lat: currentLatLng.lat,
      lng: currentLatLng.lng,
      title: title,
      description: desc,
      type: type,
      id: Date.now()
    };

    savedMarkers.push(newMarker);
    addMarker(newMarker);
  }

  persistPersonalMarkers();
  closeForm();
}

document.addEventListener("keydown", function(e) {
  if (e.key === "Escape") {
    // Во время прокладки или подтверждения маршрута Escape
    // выполняет то же действие, что и кнопка «Отменить».
    if (window.routeMode || window.routePendingConfirmation) {
      e.preventDefault();
      e.stopImmediatePropagation();

      window.dispatchEvent(new Event("cancel-party-route"));

      // Убираем клавиатурный фокус с маркера отряда,
      // чтобы браузер не оставлял вокруг него рамку.
      if (document.activeElement && document.activeElement.blur) {
        document.activeElement.blur();
      }
      return;
    }

    map.closePopup();
    closeForm();
  }
});

