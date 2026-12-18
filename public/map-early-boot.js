// Early pre-hydration MapLibre bootstrap for bare /map, in two stages:
//
//   Stage 1 - the committed prices go live. A cold phone visit already shows
//     the committed street picture and three evidence-checked prices
//     (components/map/MapOpeningEarly.tsx). Once the engine and that picture
//     are ready, this script builds the real map ON the picture and moves
//     those prices onto it as tappable markers, long before React hydrates.
//
//   Stage 2 - the full pin set. The basemap style and venues_slim.core.json
//     were prefetched from tick 0; the map swaps to the style (the picture
//     stays over it until the tiles paint) and adds the pubs source and
//     cluster layers from the shared cluster paint spec (lib/mapClusterSource.ts,
//     serialized into this element's data-cluster-spec by app/map/page.tsx).
//
// PubMapCanvas then adopts the live map (components/map/canvas/adoptEarlyMap.ts).
// Every constant shared with the app - engine URLs, camera pose, phone padding,
// attribution, shield guard, cluster paint, label font - rides in on the host
// element's data attributes, so nothing below is a second copy of an app rule.

// Pre-adoption net only: adoption applies the app's own city bounds.
const UK_MAX_BOUNDS = [[-8.7, 49.8], [1.9, 61]];
const CORE_WARM_KEY = "/data/venues_slim.core.json";
// The layer/source id the app's opening-streets hold also uses
// (components/map/canvas/openingStreets.ts): one id, one picture, both owners.
const OPENING_STREETS_ID = "opening-streets";
// Cache warm for the style server's glyph range the cluster labels need.
const GLYPH_WARM_URL = "https://tiles.openfreemap.org/fonts/Noto%20Sans%20Bold/0-255.pbf";

function isEligiblePath() {
  const path = window.location.pathname;
  if (path !== "/map" && path !== "/map/london") return false;
  if (window.location.search && window.location.search !== "?") return false;
  return true;
}

// guardRefLengthGet in lib/mapBasemapTaste.ts, over the same layer list the
// config carries: an unguarded `get` becomes a defaulted `number`.
function guardRefLengthGet(value) {
  if (!Array.isArray(value)) return value;
  if (value[0] === "number") return value;
  if (value[0] === "get" && value[1] === "ref_length") {
    return ["number", value, 0];
  }
  return value.map(guardRefLengthGet);
}

function formatPounds(price) {
  return "£" + Number(price).toFixed(2);
}

function priceBucket(price, cheapMax, avgMax) {
  if (price == null || !Number.isFinite(price)) return 3;
  if (price <= cheapMax) return 0;
  if (price <= avgMax) return 1;
  return 2;
}

function readEarlyTokens(dark) {
  const root = document.documentElement;
  const styles = getComputedStyle(root);
  const token = (name, fallback) => styles.getPropertyValue(name).trim() || fallback;
  const probe = document.createElement("span");
  probe.hidden = true;
  root.appendChild(probe);
  const resolveColor = (name, fallback) => {
    probe.style.color = "var(" + name + ", " + fallback + ")";
    const value = getComputedStyle(probe).color;
    return value && /^rgba?\(/.test(value) ? value : fallback;
  };
  const bandInk = [
    resolveColor("--price-band-cheap-ink", dark ? "#5fb389" : "#2c6b47"),
    resolveColor("--price-band-average-ink", dark ? "#f0a01a" : "#7a5a21"),
    resolveColor("--price-band-expensive-ink", dark ? "#d47a82" : "#a8463a"),
  ];
  probe.remove();
  return {
    ink: token("--map-ink", token("--ink", dark ? "#f4efe4" : "#17171a")),
    inkDeep: token("--map-ink-deep", token("--ink-deep", "#0b0b0d")),
    panelRaised: token("--map-panel-raised", token("--panel-raised", dark ? "#202024" : "#fdf9f4")),
    line: token("--map-line", token("--line", dark ? "#2e2e34" : "#e2e0e3")),
    bandInk,
  };
}

// withAlpha in components/map/canvas/tokens.ts: 6-digit hex only, else pass through.
function withAlphaEarly(color, alpha) {
  const digits = /^#([0-9a-f]{6})$/i.exec(String(color).trim());
  if (!digits) return color;
  const n = parseInt(digits[1], 16);
  return "rgba(" + ((n >> 16) & 255) + ", " + ((n >> 8) & 255) + ", " + (n & 255) + ", " + alpha + ")";
}

// substituteColors in lib/mapClusterSource.ts, over the same "@slot" names.
function substituteColors(node, colors) {
  if (typeof node === "string") {
    if (node.charCodeAt(0) !== 64) return node;
    const value = colors[node.slice(1)];
    return value === undefined ? node : value;
  }
  if (Array.isArray(node)) return node.map((item) => substituteColors(item, colors));
  if (node !== null && typeof node === "object") {
    for (const key of Object.keys(node)) node[key] = substituteColors(node[key], colors);
    return node;
  }
  return node;
}

function toCoreGeoJson(payload, cheapMax, avgMax) {
  const rows = Array.isArray(payload?.rows) ? payload.rows : [];
  const features = [];
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    if (!row || !Number.isFinite(row.lat) || !Number.isFinite(row.lng)) continue;
    const price =
      typeof row.cheapestPrice === "number" && Number.isFinite(row.cheapestPrice) && row.cheapestPrice > 0
        ? row.cheapestPrice
        : null;
    const bucket = priceBucket(price, cheapMax, avgMax);
    const props = {
      id: row.id,
      name: row.name || "",
      bucket,
      serves: true,
      story: false,
      priceLabel: price !== null ? formatPounds(price) : "",
    };
    if (price !== null) {
      props.clusterPrice = price;
    }
    features.push({
      type: "Feature",
      geometry: { type: "Point", coordinates: [row.lng, row.lat] },
      properties: props,
    });
  }
  return { type: "FeatureCollection", features };
}

function ensureCoreWarmPromise(coreUrl) {
  const existing = window.__pubmaxMapWarm;
  const json = existing && existing.json instanceof Map ? existing.json : new Map();
  window.__pubmaxMapWarm = { json };
  const cached = json.get(CORE_WARM_KEY) || json.get(coreUrl);
  if (cached) return cached;
  const promise = fetch(coreUrl, {
    credentials: "same-origin",
    cache: "force-cache",
    priority: "high",
  }).then((res) => {
    if (!res.ok) throw new Error("HTTP " + res.status);
    return res.json();
  });
  json.set(CORE_WARM_KEY, promise);
  json.set(coreUrl, promise);
  void promise.catch(() => {
    if (json.get(CORE_WARM_KEY) === promise) json.delete(CORE_WARM_KEY);
    if (json.get(coreUrl) === promise) json.delete(coreUrl);
  });
  return promise;
}

function isPrimaryBasemapSource(sourceId) {
  return sourceId === "openmaptiles" || sourceId === "carto" || sourceId === "openmaptiles_vector";
}

function markAndDispatch(name) {
  try { performance.mark(name); } catch {}
  try { window.dispatchEvent(new Event(name)); } catch {}
}

function pointWithinCanvas(canvas, x, y) {
  if (typeof document.elementsFromPoint !== "function") return true;
  const stack = document.elementsFromPoint(x, y);
  return stack[0] === canvas;
}

function queryEarlyPricedPoints(map) {
  if (!map.getLayer("cluster-count")) return [];
  const canvas = map.getCanvas();
  const rect = canvas.getBoundingClientRect();
  if (rect.width < 100 || rect.height < 100) return [];
  const features = map.queryRenderedFeatures(undefined, { layers: ["cluster-count"] });
  const points = [];
  for (let i = 0; i < features.length; i += 1) {
    const f = features[i];
    const props = f.properties || {};
    const minPrice = Number(props.minPrice);
    if (!Number.isFinite(minPrice) || minPrice <= 0 || minPrice >= 9999) continue;
    const geom = f.geometry;
    if (!geom || geom.type !== "Point" || !Array.isArray(geom.coordinates)) continue;
    const projected = map.project(geom.coordinates);
    const x = Math.round(rect.left + projected.x);
    const y = Math.round(rect.top + projected.y);
    if (x < rect.left + 8 || x > rect.right - 8 || y < rect.top + 8 || y > rect.bottom - 8) continue;
    if (!pointWithinCanvas(canvas, x, y)) continue;
    points.push({ x, y, kind: "cluster", price: minPrice, layer: "cluster-count" });
  }
  return points;
}

function visibleCanvasPresent() {
  const root = document.documentElement;
  if (root.dataset.mapPreview === "on") return false;
  const loading = document.querySelector(".mapLoading");
  if (loading && getComputedStyle(loading).display !== "none" && parseFloat(getComputedStyle(loading).opacity || "1") > 0.05) {
    return false;
  }
  const canvas = document.querySelector(".maplibregl-canvas");
  if (!canvas) return false;
  const r = canvas.getBoundingClientRect();
  if (r.width < 100 || r.height < 100) return false;
  const style = getComputedStyle(canvas);
  return style.visibility !== "hidden" && parseFloat(style.opacity || "1") > 0.05;
}

function waitForEarlyMapHost() {
  const existing = document.getElementById("pubmax-early-map-host");
  if (existing) return Promise.resolve(existing);
  if (document.readyState !== "loading") return Promise.resolve(null);
  return new Promise((resolve) => {
    let settled = false;
    const done = (el) => {
      if (settled) return;
      settled = true;
      observer.disconnect();
      document.removeEventListener("DOMContentLoaded", onDomReady);
      resolve(el);
    };
    const onDomReady = () => done(document.getElementById("pubmax-early-map-host"));
    const observer = new MutationObserver(() => {
      const el = document.getElementById("pubmax-early-map-host");
      if (el) done(el);
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
    document.addEventListener("DOMContentLoaded", onDomReady, { once: true });
  });
}

async function startEarlyMap() {
  if (!isEligiblePath()) return;
  const host = await waitForEarlyMapHost();
  if (!host) return;
  if (window.__pubmaxEarlyMap) return;

  const maplibreUrl = host.dataset.maplibreUrl;
  const workerUrl = host.dataset.workerUrl;
  const coreUrl = host.dataset.coreUrl;
  const lightStyleUrl = host.dataset.lightStyle;
  const darkStyleUrl = host.dataset.darkStyle;
  if (!maplibreUrl || !workerUrl || !coreUrl || !lightStyleUrl || !darkStyleUrl) return;

  const cheapMax = Number(host.dataset.cheapMax) || 5.65;
  const avgMax = Number(host.dataset.avgMax) || 6.5;
  const root = document.documentElement;
  const theme = root.dataset.theme === "dark" ? "dark" : "light";
  const dark = theme === "dark";
  const styleUrl = dark ? darkStyleUrl : lightStyleUrl;

  let camera = null;
  let phonePadding = null;
  let clusterSpec = null;
  let clusterFont = "Noto Sans Bold";
  let osmAttribution = "";
  let shieldLayers = [];
  let maxPixelRatio = 2;
  try {
    camera = host.dataset.camera ? JSON.parse(host.dataset.camera) : null;
    phonePadding = host.dataset.phonePadding ? JSON.parse(host.dataset.phonePadding) : null;
    clusterSpec = host.dataset.clusterSpec ? JSON.parse(host.dataset.clusterSpec) : null;
    if (host.dataset.clusterFont) clusterFont = host.dataset.clusterFont;
    if (host.dataset.osmAttribution) osmAttribution = host.dataset.osmAttribution;
    if (host.dataset.shieldLayers) shieldLayers = JSON.parse(host.dataset.shieldLayers);
    if (host.dataset.maxPixelRatio) maxPixelRatio = Number(host.dataset.maxPixelRatio) || 2;
  } catch {
    camera = null;
    phonePadding = null;
    clusterSpec = null;
  }
  if (!camera || !Array.isArray(camera.center) || !Number.isFinite(camera.zoom)) return;
  const shieldLayerSet = new Set(Array.isArray(shieldLayers) ? shieldLayers : []);

  let firstPinsSeen = false;
  try {
    firstPinsSeen = window.localStorage.getItem("pubmax:first-pins-seen:v1") === "1";
  } catch {
    firstPinsSeen = false;
  }

  // Start every critical-path fetch in parallel on tick 0.
  const maplibrePromise = (window.__pubmaxMapLibrePromise ??= import(maplibreUrl));
  const corePromise = ensureCoreWarmPromise(coreUrl);
  const stylePromise = fetch(styleUrl, { mode: "cors" })
    .then((res) => (res.ok ? res.json() : null))
    .catch(() => null);
  void fetch(GLYPH_WARM_URL, { mode: "cors" }).catch(() => {});

  // The committed street picture (the same image the opening preview shows).
  let groundRect = null;
  let groundImage = null;
  const wantOpeningGround =
    root.dataset.mapPreview === "on" && root.dataset.mapGround === "on";
  if (wantOpeningGround && host.dataset.groundRect) {
    try {
      groundRect = JSON.parse(host.dataset.groundRect);
      const groundSrc = dark ? host.dataset.groundDark : host.dataset.groundLight;
      if (groundSrc) {
        groundImage = new Image();
        groundImage.src = groundSrc;
      }
    } catch {
      groundRect = null;
      groundImage = null;
    }
  }

  // Stage 1 needs a decodable picture and at least one priced button to move;
  // anything else falls to the style-first path.
  let wantPictureStage = false;
  let pictureReady = Promise.resolve(false);
  if (wantOpeningGround && groundRect && groundImage && camera.pitch != null) {
    wantPictureStage = document.querySelector(".mapEarly .mapEarlyButton[data-lng]") !== null;
  }
  if (wantPictureStage) {
    pictureReady = new Promise((resolve) => {
      if (groundImage.complete && groundImage.naturalWidth > 0) return resolve(true);
      groundImage.addEventListener("load", () => resolve(true), { once: true });
      groundImage.addEventListener("error", () => resolve(false), { once: true });
    });
  }

  let maplibregl;
  try {
    maplibregl = await maplibrePromise;
  } catch {
    return;
  }
  if (root.dataset.earlyMap === "adopted" || root.dataset.earlyMap === "off") return;
  if (window.__pubmaxEarlyMap) return;

  if (wantPictureStage && (await pictureReady)) {
    if (root.dataset.earlyMap === "adopted" || root.dataset.earlyMap === "off") return;
    if (window.__pubmaxEarlyMap) return;
    buildBootMap(maplibregl, null, true);
    return;
  }
  const fetchedStyle = await stylePromise;
  if (root.dataset.earlyMap === "adopted" || root.dataset.earlyMap === "off") return;
  if (window.__pubmaxEarlyMap) return;
  buildBootMap(maplibregl, fetchedStyle, false);

  function buildBootMap(maplibregl, fetchedStyle, pictureStage) {
    const isMobile = window.matchMedia("(max-width: 640px), (pointer: coarse)").matches;
    const isPhoneLayout = window.matchMedia("(max-width: 640px)").matches;
    try {
      maplibregl.setWorkerUrl(workerUrl);
      if (isMobile && typeof maplibregl.setWorkerCount === "function") {
        maplibregl.setWorkerCount(1);
      }
      maplibregl.prewarm();
    } catch {
      // Continue; Map constructor will surface any fatal worker issue.
    }

    const container = document.createElement("div");
    container.style.position = "absolute";
    container.style.inset = "0";
    container.style.width = "100%";
    container.style.height = "100%";
    host.appendChild(container);

    let takenSprite = null;
    const transformStyle = (_prev, nextStyle) => {
      let style = nextStyle;
      if (!firstPinsSeen && typeof style.sprite === "string" && style.sprite) {
        takenSprite = style.sprite;
        const copy = { ...style };
        delete copy.sprite;
        style = copy;
      }
      if (Array.isArray(style.layers)) {
        style = {
          ...style,
          layers: style.layers.map((layer) => {
            if (!shieldLayerSet.has(layer.id) || !layer.filter) return layer;
            return { ...layer, filter: guardRefLengthGet(layer.filter) };
          }),
        };
      }
      return style;
    };

    const initialStyle = pictureStage
      ? pictureStyleSpec(maplibregl, camera, groundRect, groundImage.src)
      : fetchedStyle || styleUrl;

    let map;
    try {
      map = new maplibregl.Map({
        container,
        style: initialStyle,
        transformStyle,
        center: camera.center,
        zoom: camera.zoom,
        pitch: camera.pitch,
        bearing: Number.isFinite(camera.bearing) ? camera.bearing : 0,
        maxBounds: UK_MAX_BOUNDS,
        fadeDuration: 0,
        pixelRatio: Math.min(window.devicePixelRatio || 1, maxPixelRatio),
        attributionControl: { compact: true, customAttribution: osmAttribution },
      });
    } catch {
      container.remove();
      return;
    }

    if (isPhoneLayout && phonePadding) {
      try {
        map.setPadding(phonePadding);
      } catch {
        // Ignore padding error if viewport collapsed.
      }
    }

    let disposed = false;
    let adopted = false;
    let keepReveal = false;
    let openingStreetsInstalled = false;
    let openingStreetsDrawn = false;
    let revealScheduled = false;
    let styleSwapQueued = false;
    let fallbackTimer = null;
    let styleLoadedAt = 0;
    let markers = [];
    let pricesShown = false;

    // Adoption detaches this script from a map it no longer owns - unless the
    // boot's pubs source is already on it: then the reveal machinery stays
    // armed, so the early map finishes revealing on the adopted canvas.
    function revealStopped() {
      return disposed || (adopted && !keepReveal);
    }

    function removeEarlyMarkers() {
      for (const marker of markers) {
        try { marker.remove(); } catch {}
      }
      markers.length = 0;
    }

    function markerPricedPoints() {
      const points = [];
      for (const marker of markers) {
        const pin = marker.getElement();
        const box = pin.getBoundingClientRect();
        if (box.width === 0 || box.height === 0) continue;
        const x = Math.round(box.left + box.width / 2);
        const y = Math.round(box.top + box.height / 2);
        const top = document.elementFromPoint(x, y);
        if (!top || (top !== pin && !pin.contains(top))) continue;
        const at = marker.getLngLat();
        points.push({ kind: "pin", id: pin.dataset.venueId, x, y, lng: at.lng, lat: at.lat });
      }
      return points;
    }

    function earlyPricedPoints() {
      return markers.length > 0 ? markerPricedPoints() : queryEarlyPricedPoints(map);
    }

    function installTapProbe() {
      window.__pubmaxPaintedMapTapPoints = {
        all: earlyPricedPoints,
        priced: earlyPricedPoints,
        pin: markerPricedPoints,
        cluster: () => queryEarlyPricedPoints(map),
      };
    }

    const handle = {
      map,
      container,
      host,
      theme,
      styleLoaded: false,
      revealed: false,
      basemapPainted: false,
      takenSprite: null,
      fetchedStyle: pictureStage ? null : fetchedStyle,
      openingStreetsClear: null,
      pendingTapVenueId: null,
      paintedAt: null,
      detachForAdoption(keepRevealFlag) {
        adopted = true;
        keepReveal = Boolean(keepRevealFlag);
        if (!keepReveal) {
          if (fallbackTimer !== null) {
            clearTimeout(fallbackTimer);
            fallbackTimer = null;
          }
          map.off("sourcedata", onSourceData);
          map.off("render", onRenderCheck);
        }
        handle.takenSprite = takenSprite;
      },
      dispose() {
        if (disposed) return;
        disposed = true;
        handle.detachForAdoption(false);
        if (handle.openingStreetsClear) {
          handle.openingStreetsClear();
          handle.openingStreetsClear = null;
        }
        removeEarlyMarkers();
        try {
          map.remove();
        } catch {
          // Ignore remove failures on disposed context.
        }
        container.remove();
      },
    };
    window.__pubmaxEarlyMap = handle;

    function showEarlyPrices() {
      if (revealStopped() || pricesShown || !pictureStage) return;
      pricesShown = true;
      root.dataset.earlyMap = "shown";
      if (root.dataset.mapPreview === "on") {
        root.dataset.mapPreview = "done";
        markAndDispatch("pubmax:opening-preview-done");
      }
      const buttons = document.querySelectorAll(".mapEarly .mapEarlyButton[data-lng]");
      for (const button of buttons) {
        const lng = Number(button.dataset.lng);
        const lat = Number(button.dataset.lat);
        if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
        const pin = button.cloneNode(true);
        // The plane's 3D offsets no longer apply; the marker anchors itself.
        pin.removeAttribute("style");
        pin.classList.add("mapEarlyOnMap");
        const timed = pin.querySelector("[elementtiming]");
        if (timed) timed.removeAttribute("elementtiming");
        try {
          markers.push(new maplibregl.Marker({ element: pin }).setLngLat([lng, lat]).addTo(map));
        } catch {
          // Skip a marker that failed to mount; the map itself stays up.
        }
      }
      installTapProbe();
      window.addEventListener("pubmax:pin-reveal", removeEarlyMarkers, { once: true });
    }

    // The picture as a style: one image source, one raster layer, no glyphs.
    function pictureStyleSpec(maplibregl, cameraPose, groundRect2, pictureUrl) {
      const origin = maplibregl.MercatorCoordinate.fromLngLat(cameraPose.center);
      const world = 512 * Math.pow(2, cameraPose.zoom);
      const corner = (x, y) =>
        new maplibregl.MercatorCoordinate(origin.x + x / world, origin.y + y / world)
          .toLngLat()
          .toArray();
      const { x, y, width, height } = groundRect2;
      return {
        version: 8,
        sources: {
          [OPENING_STREETS_ID]: {
            type: "image",
            url: pictureUrl,
            coordinates: [
              corner(x, y),
              corner(x + width, y),
              corner(x + width, y + height),
              corner(x, y + height),
            ],
          },
        },
        layers: [
          { id: OPENING_STREETS_ID, type: "raster", source: OPENING_STREETS_ID, paint: { "raster-fade-duration": 0 } },
        ],
      };
    }

    function installOpeningStreets() {
      if (revealStopped() || openingStreetsInstalled || !handle.styleLoaded) return;
      if (!groundImage || !groundRect || !groundImage.complete || !groundImage.naturalWidth) return;
      if ((root.dataset.mapPreview !== "on" && root.dataset.earlyMap !== "shown") || root.dataset.theme !== theme) return;
      openingStreetsInstalled = true;

      const origin = maplibregl.MercatorCoordinate.fromLngLat(camera.center);
      const world = 512 * Math.pow(2, camera.zoom);
      const corner = (x, y) =>
        new maplibregl.MercatorCoordinate(origin.x + x / world, origin.y + y / world)
          .toLngLat()
          .toArray();
      const { x, y, width, height } = groundRect;
      const coordinates = [
        corner(x, y),
        corner(x + width, y),
        corner(x + width, y + height),
        corner(x, y + height),
      ];

      const onStreetsDraw = () => {
        if (map.getLayer(OPENING_STREETS_ID) && map.isSourceLoaded(OPENING_STREETS_ID)) {
          openingStreetsDrawn = true;
          container.dataset.openingStreets = "drawn";
          maybeReveal();
        }
      };
      const onStreetsData = (ev) => {
        if (ev.sourceId === OPENING_STREETS_ID && ev.sourceDataType === "idle") {
          map.once("render", onStreetsDraw);
        }
      };
      const onStreetsZoom = () => {
        if (Math.abs(map.getZoom() - camera.zoom) > 1.01) removeStreets();
      };
      const clear = () => {
        delete container.dataset.openingStreets;
        map.off("sourcedata", onStreetsData);
        map.off("render", onStreetsDraw);
        map.off("zoom", onStreetsZoom);
        map.off("remove", clear);
        map.off("style.load", clear);
        handle.openingStreetsClear = null;
      };
      const removeStreets = () => {
        clear();
        try {
          if (map.getLayer(OPENING_STREETS_ID)) map.removeLayer(OPENING_STREETS_ID);
          if (map.getSource(OPENING_STREETS_ID)) map.removeSource(OPENING_STREETS_ID);
        } catch {
          // Ignore teardown errors.
        }
      };

      try {
        map.on("sourcedata", onStreetsData);
        map.on("zoom", onStreetsZoom);
        map.on("remove", clear);
        map.once("style.load", clear);
        handle.openingStreetsClear = clear;
        map.addSource(OPENING_STREETS_ID, { type: "image", coordinates });
        map.getSource(OPENING_STREETS_ID).updateImage({ image: groundImage });
        const beforeId = map.getLayer("clusters-casing") ? "clusters-casing" : undefined;
        map.addLayer(
          {
            id: OPENING_STREETS_ID,
            type: "raster",
            source: OPENING_STREETS_ID,
            paint: { "raster-fade-duration": 0 },
          },
          beforeId,
        );
        map.once("render", onStreetsDraw);
      } catch {
        removeStreets();
      }
    }

    function addClusterLayers(geojson) {
      if (revealStopped() || !handle.styleLoaded) return;
      if (map.getSource("pubs")) return;
      if (!clusterSpec || !Array.isArray(clusterSpec.layers) || clusterSpec.layers.length === 0) return;
      try {
        map.addSource("pubs", {
          type: "geojson",
          data: geojson,
          cluster: clusterSpec.cluster,
          generateId: clusterSpec.generateId,
          clusterMaxZoom: clusterSpec.clusterMaxZoom,
          clusterRadius: clusterSpec.clusterRadius,
          clusterProperties: clusterSpec.clusterProperties,
        });
      } catch {
        return;
      }
      const tokens = readEarlyTokens(dark);
      const colors = {
        textInk: dark ? tokens.ink : tokens.inkDeep,
        panelRaised: tokens.panelRaised,
        halo: withAlphaEarly(tokens.panelRaised, 0.75),
        line: tokens.line,
        bandInk0: tokens.bandInk[0],
        bandInk1: tokens.bandInk[1],
        bandInk2: tokens.bandInk[2],
      };
      for (const template of clusterSpec.layers) {
        const layer = substituteColors(JSON.parse(JSON.stringify(template)), colors);
        if (layer.layout) layer.layout["text-font"] = [clusterFont];
        try {
          map.addLayer(layer);
        } catch {
          // Skip a layer that failed to mount; the source still feeds the rest.
        }
      }
      installTapProbe();
    }

    function groundIsReady() {
      if (handle.basemapPainted) return true;
      if (wantOpeningGround && openingStreetsDrawn) return true;
      if (styleLoadedAt > 0 && performance.now() - styleLoadedAt >= 2000) return true;
      return false;
    }

    function hasRenderedPricedCluster() {
      if (!map.getLayer("cluster-count") || !map.isSourceLoaded("pubs")) return false;
      const features = map.queryRenderedFeatures(undefined, { layers: ["cluster-count"] });
      for (let i = 0; i < features.length; i += 1) {
        const minPrice = Number(features[i].properties && features[i].properties.minPrice);
        if (Number.isFinite(minPrice) && minPrice > 0 && minPrice < 9999) return true;
      }
      return false;
    }

    function maybeReveal() {
      if (revealStopped() || handle.revealed || revealScheduled) return;
      if (!handle.styleLoaded || !groundIsReady()) return;
      if (!hasRenderedPricedCluster()) return;
      revealScheduled = true;

      requestAnimationFrame(() => {
        if (revealStopped() || handle.revealed) return;
        if (!hasRenderedPricedCluster()) {
          revealScheduled = false;
          return;
        }
        handle.revealed = true;
        if (fallbackTimer !== null) {
          clearTimeout(fallbackTimer);
          fallbackTimer = null;
        }
        markAndDispatch("pubmax:pubs-source-loaded");
        // "adopted" is PubMapCanvas's state; the events carry the reveal.
        if (!adopted) root.dataset.earlyMap = "ready";
        window.dispatchEvent(new Event("pubmax:early-map-ready"));
        if (root.dataset.mapPreview === "on") {
          root.dataset.mapPreview = "done";
          markAndDispatch("pubmax:opening-preview-done");
        }
        markAndDispatch("pubmax:pins-visible");
        markAndDispatch("pubmax:pin-reveal");
        map.triggerRepaint();

        requestAnimationFrame(() => {
          if (disposed) return;
          if (!visibleCanvasPresent()) return;
          const priced = earlyPricedPoints();
          if (priced.length === 0) return;
          handle.paintedAt = performance.now();
          markAndDispatch("pubmax:priced-pin-painted");
        });
      });
    }

    function onSourceData(ev) {
      if (revealStopped()) return;
      if (isPrimaryBasemapSource(ev.sourceId) && ev.isSourceLoaded) {
        if (!handle.basemapPainted) {
          handle.basemapPainted = true;
          if (handle.openingStreetsClear) {
            const clear = handle.openingStreetsClear;
            clear();
            try {
              if (map.getLayer(OPENING_STREETS_ID)) map.removeLayer(OPENING_STREETS_ID);
              if (map.getSource(OPENING_STREETS_ID)) map.removeSource(OPENING_STREETS_ID);
            } catch {
              // Ignore cleanup failures.
            }
          }
          markAndDispatch("pubmax:basemap-drawn");
        }
        maybeReveal();
        return;
      }
      if (ev.sourceId === OPENING_STREETS_ID && ev.sourceDataType === "idle" && pictureStage) {
        map.once("render", onPictureDrawn);
        return;
      }
      if (ev.sourceId === "pubs" && ev.isSourceLoaded) {
        maybeReveal();
      }
    }

    function onRenderCheck() {
      if (revealStopped() || handle.revealed) return;
      maybeReveal();
    }

    function onPictureDrawn() {
      if (revealStopped()) return;
      if (map.getLayer(OPENING_STREETS_ID) && map.isSourceLoaded(OPENING_STREETS_ID)) {
        openingStreetsDrawn = true;
      }
      showEarlyPrices();
      swapToBasemap();
    }

    // Stage 2: swap the picture for the prefetched basemap style. The picture
    // stays the visible ground through the swap, so this waits for its draw.
    function swapToBasemap() {
      if (revealStopped() || handle.styleLoaded || styleSwapQueued) return;
      styleSwapQueued = true;
      void stylePromise.then((fetched) => {
        handle.fetchedStyle = fetched;
        if (revealStopped() || handle.styleLoaded) return;
        try {
          map.setStyle(fetched || styleUrl, { diff: false, transformStyle });
          map.once("style.load", () => onBasemapStyleLoaded(fetched));
        } catch {
          // Leave the picture map standing; the app owns style failure UI.
        }
      });
    }

    function onBasemapStyleLoaded(fetched) {
      if (revealStopped()) return;
      handle.styleLoaded = true;
      handle.takenSprite = takenSprite;
      handle.fetchedStyle = fetched;
      styleLoadedAt = performance.now();
      installOpeningStreets();
      fallbackTimer = setTimeout(maybeReveal, 2000);
      void corePromise
        .then((payload) => {
          if (revealStopped()) return;
          addClusterLayers(toCoreGeoJson(payload, cheapMax, avgMax));
          maybeReveal();
        })
        .catch(() => {
          // React's slim loader will retry and populate pubs after hydration.
        });
    }

    map.on("sourcedata", onSourceData);
    map.on("render", onRenderCheck);

    if (pictureStage) {
      // One render after the style load is the backstop for a cached image;
      // the sourcedata idle branch above covers an image that arrives later.
      map.once("style.load", () => {
        if (revealStopped()) return;
        map.once("render", onPictureDrawn);
      });
    } else {
      map.once("style.load", () => onBasemapStyleLoaded(fetchedStyle));
    }
  }
}

startEarlyMap();
