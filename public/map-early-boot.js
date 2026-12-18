// Early pre-hydration MapLibre bootstrap for bare /map.
// Starts MapLibre ESM, worker pool, OpenFreeMap style, glyph PBF warmup, and
// venues_slim.core.json in parallel before React hydration finishes, then hands
// the live map instance to PubMapCanvas via window.__pubmaxEarlyMap.

const OPEN_CENTER = [-0.12, 51.52];
const OPEN_ZOOM = 12;
const OPEN_PITCH = 38;
const OPEN_BEARING = 0;
const UK_MAX_BOUNDS = [[-8.7, 49.8], [1.9, 61]];
const PHONE_PADDING = { top: 112, right: 0, bottom: 296, left: 0 };
const OSM_ATTRIBUTION = '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap</a>';
const NUMERIC_SHIELD_LAYERS = new Set(["highway_shield_non_us", "highway_shield_us", "highway_shield_us_interstate", "highway_shield_us_other"]);
const CORE_WARM_KEY = "/data/venues_slim.core.json";
const OPENING_STREETS_ID = "opening-streets";
const GLYPH_WARM_URL = "https://tiles.openfreemap.org/fonts/Noto%20Sans%20Bold/0-255.pbf";
const CLUSTER_PRICE_NONE = 9999;
const CLUSTER_PRICE_KEY_NONE = 99999999;
const CLUSTER_RADIUS_PX = 88;
const CLUSTER_MAX_ZOOM = 13;
const CLUSTER_MAX_RADIUS_PX = 24;
const CLUSTER_MIN_RADIUS_PX = 19;
const CLUSTER_DISC_SMALL_FROM_ZOOM = 13;
const CLUSTER_CASING_PX = 1.5;
const CLUSTER_RING_PX = 1.5;

function isEligiblePath() {
  const path = window.location.pathname;
  if (path !== "/map" && path !== "/map/london") return false;
  if (window.location.search && window.location.search !== "?") return false;
  return true;
}

function guardRefLengthGet(expr) {
  if (!Array.isArray(expr)) return expr;
  if (expr.length === 2 && expr[0] === "get" && expr[1] === "ref_length") {
    return ["coalesce", ["to-number", ["get", "ref_length"]], 0];
  }
  return expr.map((item) => (Array.isArray(item) ? guardRefLengthGet(item) : item));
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
    probe.style.color = `var(${name}, ${fallback})`;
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
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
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
    if (!Number.isFinite(minPrice) || minPrice <= 0 || minPrice >= CLUSTER_PRICE_NONE) continue;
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

  // Reuse the opening street snapshot on a cold phone visit.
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

  Promise.all([maplibrePromise, stylePromise]).then(([maplibregl, fetchedStyle]) => {
    if (root.dataset.earlyMap === "adopted" || root.dataset.earlyMap === "off") return;
    if (window.__pubmaxEarlyMap) return;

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
            if (!NUMERIC_SHIELD_LAYERS.has(layer.id) || !layer.filter) return layer;
            return { ...layer, filter: guardRefLengthGet(layer.filter) };
          }),
        };
      }
      return style;
    };

    let map;
    try {
      map = new maplibregl.Map({
        container,
        style: fetchedStyle || styleUrl,
        transformStyle,
        center: OPEN_CENTER,
        zoom: OPEN_ZOOM,
        pitch: OPEN_PITCH,
        bearing: OPEN_BEARING,
        maxBounds: UK_MAX_BOUNDS,
        fadeDuration: 0,
        pixelRatio: Math.min(window.devicePixelRatio || 1, 2),
        attributionControl: { compact: true, customAttribution: OSM_ATTRIBUTION },
      });
    } catch {
      container.remove();
      return;
    }

    if (isPhoneLayout) {
      try {
        map.setPadding(PHONE_PADDING);
      } catch {
        // Ignore padding error if viewport collapsed.
      }
    }

    let disposed = false;
    let adopted = false;
    let openingStreetsInstalled = false;
    let openingStreetsDrawn = false;
    let revealScheduled = false;
    let fallbackTimer = null;
    let styleLoadedAt = 0;

    const handle = {
      map,
      container,
      host,
      theme,
      styleLoaded: false,
      revealed: false,
      basemapPainted: false,
      takenSprite: null,
      openingStreetsClear: null,
      pendingTapVenueId: null,
      paintedAt: null,
      detachForAdoption() {
        adopted = true;
        if (fallbackTimer !== null) {
          clearTimeout(fallbackTimer);
          fallbackTimer = null;
        }
        map.off("sourcedata", onSourceData);
        map.off("render", onRenderCheck);
        map.off("click", "clusters", onClusterClick);
        handle.takenSprite = takenSprite;
      },
      dispose() {
        if (disposed) return;
        disposed = true;
        handle.detachForAdoption();
        if (handle.openingStreetsClear) {
          handle.openingStreetsClear();
          handle.openingStreetsClear = null;
        }
        try {
          map.remove();
        } catch {
          // Ignore remove failures on disposed context.
        }
        container.remove();
      },
    };
    window.__pubmaxEarlyMap = handle;

    function installOpeningStreets() {
      if (adopted || disposed || openingStreetsInstalled || !handle.styleLoaded) return;
      if (!groundImage || !groundRect || !groundImage.complete || !groundImage.naturalWidth) return;
      if (root.dataset.mapPreview !== "on" || root.dataset.theme !== theme) return;
      openingStreetsInstalled = true;

      const origin = maplibregl.MercatorCoordinate.fromLngLat(OPEN_CENTER);
      const world = 512 * Math.pow(2, OPEN_ZOOM);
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
        if (Math.abs(map.getZoom() - OPEN_ZOOM) > 1.01) removeStreets();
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
      if (adopted || disposed || !handle.styleLoaded) return;
      if (map.getSource("pubs")) return;
      const tokens = readEarlyTokens(dark);
      const discRadius = (outer) => outer - CLUSTER_CASING_PX - CLUSTER_RING_PX;
      const radiusExpr = (casing) => [
        "step",
        ["zoom"],
        casing ? CLUSTER_MAX_RADIUS_PX : discRadius(CLUSTER_MAX_RADIUS_PX),
        CLUSTER_DISC_SMALL_FROM_ZOOM,
        casing ? CLUSTER_MIN_RADIUS_PX : discRadius(CLUSTER_MIN_RADIUS_PX),
      ];
      const minPriceExpr = ["coalesce", ["get", "minPrice"], CLUSTER_PRICE_NONE];
      const hasFigure = ["<", minPriceExpr, CLUSTER_PRICE_NONE];
      const figureBand = [
        "%",
        ["coalesce", ["get", "minPriceKey"], CLUSTER_PRICE_KEY_NONE],
        10,
      ];
      const textInk = dark ? tokens.ink : tokens.inkDeep;
      const figureExpr = [
        "case",
        hasFigure,
        [
          "concat",
          "£",
          [
            "number-format",
            ["/", ["round", ["*", minPriceExpr, 100]], 100],
            { locale: "en-GB", "min-fraction-digits": 2, "max-fraction-digits": 2 },
          ],
        ],
        ["to-string", ["get", "point_count_abbreviated"]],
      ];

      map.addSource("pubs", {
        type: "geojson",
        data: geojson,
        generateId: true,
        cluster: true,
        clusterMaxZoom: CLUSTER_MAX_ZOOM,
        clusterRadius: CLUSTER_RADIUS_PX,
        clusterProperties: {
          minFairPence: ["min", ["coalesce", ["get", "fairPence"], 2147483647]],
          b0: ["+", ["case", ["==", ["get", "bucket"], 0], 1, 0]],
          b1: ["+", ["case", ["==", ["get", "bucket"], 1], 1, 0]],
          b2: ["+", ["case", ["==", ["get", "bucket"], 2], 1, 0]],
          b3: ["+", ["case", ["==", ["get", "bucket"], 3], 1, 0]],
          s0: ["+", ["case", ["==", ["get", "spoonsBucket"], 0], 1, 0]],
          s1: ["+", ["case", ["==", ["get", "spoonsBucket"], 1], 1, 0]],
          s2: ["+", ["case", ["==", ["get", "spoonsBucket"], 2], 1, 0]],
          s3: ["+", ["case", ["==", ["get", "spoonsBucket"], 3], 1, 0]],
          minPrice: ["min", ["coalesce", ["get", "clusterPrice"], CLUSTER_PRICE_NONE]],
          minPriceKey: [
            "min",
            [
              "case",
              ["has", "clusterPrice"],
              [
                "+",
                ["*", ["round", ["*", ["get", "clusterPrice"], 100]], 10],
                ["min", ["coalesce", ["get", "bucket"], 3], 3],
              ],
              CLUSTER_PRICE_KEY_NONE,
            ],
          ],
        },
      });

      map.addLayer({
        id: "clusters-casing",
        type: "circle",
        source: "pubs",
        filter: ["has", "point_count"],
        paint: {
          "circle-color": textInk,
          "circle-radius": radiusExpr(true),
          "circle-opacity": 1,
          "circle-opacity-transition": { duration: 0, delay: 0 },
        },
      });
      map.addLayer({
        id: "clusters",
        type: "circle",
        source: "pubs",
        filter: ["has", "point_count"],
        paint: {
          "circle-color": tokens.panelRaised,
          "circle-stroke-color": tokens.line,
          "circle-stroke-width": CLUSTER_RING_PX,
          "circle-stroke-opacity": 1,
          "circle-radius": radiusExpr(false),
          "circle-opacity": 1,
          "circle-opacity-transition": { duration: 0, delay: 0 },
          "circle-stroke-opacity-transition": { duration: 0, delay: 0 },
        },
      });
      map.addLayer({
        id: "cluster-count-badge",
        type: "symbol",
        source: "pubs",
        filter: ["all", ["has", "point_count"], hasFigure],
        layout: {
          "text-field": ["concat", ["to-string", ["get", "point_count_abbreviated"]], " pubs"],
          "text-font": ["Noto Sans Bold"],
          "text-size": 10.5,
          "text-anchor": "top",
          "text-offset": [
            "step",
            ["zoom"],
            ["literal", [0, 2.571]],
            CLUSTER_DISC_SMALL_FROM_ZOOM,
            ["literal", [0, 2.095]],
          ],
          "text-allow-overlap": false,
          "text-padding": 0,
          "text-ignore-placement": false,
        },
        paint: {
          "text-color": textInk,
          "text-halo-color": tokens.panelRaised,
          "text-halo-width": 2,
          "text-opacity": 1,
          "text-opacity-transition": { duration: 0, delay: 0 },
        },
      });
      map.addLayer({
        id: "cluster-count",
        type: "symbol",
        source: "pubs",
        filter: ["has", "point_count"],
        layout: {
          "text-field": [
            "case",
            hasFigure,
            [
              "format",
              "from",
              { "font-scale": 0.72, "text-color": textInk },
              "\n",
              {},
              figureExpr,
              { "text-color": ["match", figureBand, 0, tokens.bandInk[0], 1, tokens.bandInk[1], 2, tokens.bandInk[2], textInk] },
            ],
            ["format", ["to-string", ["get", "point_count_abbreviated"]], { "text-color": textInk }],
          ],
          "text-font": ["Noto Sans Bold"],
          "text-size": ["step", ["zoom"], 12.5, CLUSTER_DISC_SMALL_FROM_ZOOM, 10.5],
          "text-letter-spacing": 0.01,
          "text-allow-overlap": true,
          "text-ignore-placement": false,
          "text-padding": 4,
          "symbol-sort-key": minPriceExpr,
        },
        paint: {
          "text-color": textInk,
          "text-halo-color": tokens.panelRaised,
          "text-halo-width": 1,
          "text-opacity": 1,
          "text-opacity-transition": { duration: 0, delay: 0 },
        },
      });

      window.__pubmaxPaintedMapTapPoints = {
        all: () => queryEarlyPricedPoints(map),
        priced: () => queryEarlyPricedPoints(map),
        pin: () => [],
        cluster: () => queryEarlyPricedPoints(map),
      };
      map.on("click", "clusters", onClusterClick);
    }

    function onClusterClick(ev) {
      const feature = ev.features && ev.features[0];
      if (!feature) return;
      const clusterId = feature.properties && feature.properties.cluster_id;
      const coords = feature.geometry && feature.geometry.coordinates;
      const source = map.getSource("pubs");
      if (clusterId == null || !coords || !source || typeof source.getClusterExpansionZoom !== "function") {
        return;
      }
      source.getClusterExpansionZoom(clusterId).then((zoom) => {
        if (disposed || adopted) return;
        map.easeTo({ center: coords, zoom: Math.min(zoom + 0.5, 16), duration: 420 });
      }).catch(() => {});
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
        if (Number.isFinite(minPrice) && minPrice > 0 && minPrice < CLUSTER_PRICE_NONE) return true;
      }
      return false;
    }

    function maybeReveal() {
      if (adopted || disposed || handle.revealed || revealScheduled) return;
      if (!handle.styleLoaded || !groundIsReady()) return;
      if (!hasRenderedPricedCluster()) return;
      revealScheduled = true;

      requestAnimationFrame(() => {
        if (adopted || disposed || handle.revealed) return;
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
        root.dataset.earlyMap = "ready";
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
          const priced = queryEarlyPricedPoints(map);
          if (priced.length === 0) return;
          handle.paintedAt = performance.now();
          markAndDispatch("pubmax:priced-pin-painted");
        });
      });
    }

    function onSourceData(ev) {
      if (adopted || disposed) return;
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
      if (ev.sourceId === "pubs" && ev.isSourceLoaded) {
        maybeReveal();
      }
    }

    function onRenderCheck() {
      if (adopted || disposed || handle.revealed) return;
      maybeReveal();
    }

    map.on("sourcedata", onSourceData);
    map.on("render", onRenderCheck);

    map.once("style.load", () => {
      if (adopted || disposed) return;
      handle.styleLoaded = true;
      handle.takenSprite = takenSprite;
      styleLoadedAt = performance.now();
      if (wantOpeningGround && groundImage) {
        if (groundImage.complete && groundImage.naturalWidth > 0) {
          installOpeningStreets();
        } else {
          groundImage.addEventListener("load", installOpeningStreets, { once: true });
        }
      }
      fallbackTimer = setTimeout(maybeReveal, 2000);
      void corePromise
        .then((payload) => {
          if (adopted || disposed) return;
          addClusterLayers(toCoreGeoJson(payload, cheapMax, avgMax));
          maybeReveal();
        })
        .catch(() => {
          // React's slim loader will retry and populate pubs after hydration.
        });
    });
  }).catch(() => {
    // Fall back silently to normal PubMapCanvas mount.
  });
}

startEarlyMap();
