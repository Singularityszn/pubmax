// Start one map on the opening street image. React adopts it in bootMap.ts.
(function () {
  var root = document.documentElement;
  var config;
  try { config = JSON.parse(document.currentScript.dataset.config); } catch { return; }

  function preloadModule(href) {
    if (!href) return;
    var preload = document.createElement("link");
    preload.rel = "modulepreload";
    preload.href = href;
    preload.fetchPriority = "high";
    document.head.append(preload);
  }
  function openEngine() {
    if (!window.__pubmaxMapEngine) {
      preloadModule(config.engine);
      preloadModule(config.shared);
    }
    var pending = window.__pubmaxMapEngine ??= import(config.engine).catch(function (error) {
      if (window.__pubmaxMapEngine === pending) delete window.__pubmaxMapEngine;
      throw error;
    });
    return pending;
  }
  function warmEngine() { openEngine().catch(function () {}); }
  function afterPrices(fetchMap) {
    var started = false;
    function begin() {
      if (started) return;
      started = true;
      fetchMap();
    }
    (function whenPricesShow() {
      if (started) return;
      if (document.querySelector(".mapEarly")?.getClientRects().length) begin();
      else requestAnimationFrame(whenPricesShow);
    })();
    document.addEventListener("DOMContentLoaded", begin, { once: true });
  }

  var holder = window.__pubmaxLastMap && document.querySelector(".mapLastPicture");
  if (holder) {
    var last = window.__pubmaxLastMap.picture;
    root.dataset.mapPreview = "last";
    holder.append(last);
    last.decode().then(function () { performance.mark("pubmax:last-map-shown"); }).catch(function () {});
    // If the app never starts, the loading line must say so. A picture alone looks like a working map.
    setTimeout(function () {
      if (root.dataset.mapPreview !== "last" || document.querySelector(".maplibregl-canvas")) return;
      holder.replaceChildren();
      root.dataset.mapPreview = "done";
    }, 8000);
  }
  if (root.dataset.mapPreview !== "on") return warmEngine();
  var tag = new RegExp(config.linkTag);
  var named = Array.from(new URLSearchParams(location.search).keys()).some((key) => !tag.test(key));
  if (!root.dataset.mapGround || named) return afterPrices(warmEngine);
  var wide = root.dataset.mapGround === "wide";
  var streets = wide ? config.streets.wide : config.streets;

  var recovery = new AbortController();
  var originalUrl = location.href;
  function stopRecovery() { recovery.abort(); }
  var listen = { signal: recovery.signal, capture: true };
  window.addEventListener("pointerdown", stopRecovery, listen);
  window.addEventListener("click", stopRecovery, listen);
  window.addEventListener("keydown", stopRecovery, listen);
  window.addEventListener("input", stopRecovery, listen);
  window.addEventListener("pagehide", stopRecovery, listen);
  window.addEventListener("error", function onError(event) {
    if (navigator.onLine || history.state?.pubmaxMapRetried || !(event.target instanceof HTMLScriptElement)) return;
    if (!event.target.src.startsWith(location.origin + "/_next/static/chunks/")) return;
    window.removeEventListener("error", onError, true);
    window.removeEventListener("load", stopRecovery);
    var delay = 1000;
    var timer;
    recovery.signal.addEventListener("abort", function () { clearTimeout(timer); });
    function stillWaiting() {
      return !recovery.signal.aborted && location.href === originalUrl && document.querySelector("main.mapSkeleton");
    }
    async function probe() {
      if (!stillWaiting()) return stopRecovery();
      if (!navigator.onLine) return waitForNetwork();
      var request = new AbortController();
      function cancel() { request.abort(); }
      recovery.signal.addEventListener("abort", cancel);
      var timeout = setTimeout(cancel, 5000);
      var response;
      try {
        response = await fetch(originalUrl, { method: "HEAD", cache: "no-store", redirect: "error", signal: request.signal });
      } catch {
      } finally {
        clearTimeout(timeout);
        recovery.signal.removeEventListener("abort", cancel);
      }
      if (!stillWaiting()) return stopRecovery();
      if (!navigator.onLine || !response?.ok) {
        if (!navigator.onLine || delay > 32000) return waitForNetwork();
        timer = setTimeout(probe, delay);
        delay *= 2;
        return;
      }
      stopRecovery();
      try {
        history.replaceState({ ...history.state, pubmaxMapRetried: true }, "");
        location.reload();
      } catch {}
    }
    function waitForNetwork() {
      delay = 1000;
      window.addEventListener("online", probe, { ...listen, once: true });
    }
    waitForNetwork();
  }, listen);
  window.addEventListener("load", stopRecovery, { signal: recovery.signal, once: true });

  var dark = root.dataset.theme === "dark";
  var picture = new Image();
  picture.fetchPriority = "high";
  picture.src = streets[dark ? "dark" : "light"];
  var controller = new AbortController();
  var pubs;
  var host = document.createElement("div");
  host.className = "mapBoot";
  host.style.cssText = "position:fixed;inset:0;left:var(--desktop-split-list-width);z-index:21;visibility:hidden;pointer-events:none";
  document.body.append(host);
  var boot = { host: host, wide: wide, map: null, loaded: false, picture: picture, controller: controller };
  var finishPubs = function () {};
  window.__pubmaxMapBoot = boot;

  function abandon() {
    controller.abort();
    finishPubs();
    var map = boot.map;
    boot.map = null;
    if (window.__pubmaxMapBoot === boot) delete window.__pubmaxMapBoot;
    delete root.dataset.mapBoot;
    if (map) map.remove();
    host.remove();
  }

  function start(engine) {
    var early = document.querySelector(".mapEarly");
    if (!early || getComputedStyle(early).display === "none" || window.__pubmaxMapBoot !== boot || root.dataset.mapPreview !== "on") {
      return abandon();
    }
    var view = config.view;
    var origin = engine.MercatorCoordinate.fromLngLat(view.center);
    var world = 512 * Math.pow(2, view.zoom);
    function corner(x, y) {
      return new engine.MercatorCoordinate(origin.x + x / world, origin.y + y / world).toLngLat().toArray();
    }
    function drawStreets(id, image, rect, below) {
      map.addSource(id, {
        type: "image",
        coordinates: [
          corner(rect.x, rect.y),
          corner(rect.x + rect.width, rect.y),
          corner(rect.x + rect.width, rect.y + rect.height),
          corner(rect.x, rect.y + rect.height),
        ],
      });
      map.getSource(id).updateImage({ image: image });
      map.addLayer({ id: id, type: "raster", source: id, paint: { "raster-fade-duration": 0 } }, below);
    }
    engine.setWorkerUrl(config.worker);
    var map = new engine.Map({
      container: host,
      style: { version: 8, sources: {}, layers: [] },
      center: view.center,
      zoom: view.zoom,
      pitch: view.pitch,
      bearing: view.bearing,
      fadeDuration: 0,
      pixelRatio: Math.min(window.devicePixelRatio || 1, config.maxPixelRatio),
      attributionControl: { compact: true, customAttribution: config.attribution },
    });
    boot.map = map;
    var gl = map.getCanvas().getContext("webgl2");
    var gpu = gl?.getExtension("WEBGL_debug_renderer_info");
    boot.renderer = gpu ? String(gl.getParameter(gpu.UNMASKED_RENDERER_WEBGL)) : "";
    if (new RegExp(config.softwareRenderer, "i").test(boot.renderer)) {
      // Without a graphics card, a wide map is slow to draw. The app draws it once, over the street picture.
      if (wide) return abandon();
      map.setPixelRatio(1);
    }
    if (!wide) map.setPadding(config.phonePadding);
    map.once("remove", function () { boot.map = null; abandon(); });
    map.on("movestart", function onDrag(event) {
      if (!event.originalEvent) return;
      map.off("movestart", onDrag);
      // The page's own copy of the streets cannot follow a finger.
      root.dataset.mapMoved = "true";
      // A phone's picture ends just past the screen, so the first drag asks for the wide one.
      if (wide || controller.signal.aborted) return;
      var more = new Image();
      more.addEventListener("load", function () {
        try {
          if (map.getLayer("streets")) drawStreets("streets-wide", more, config.streets.wide.rect, "streets");
        } catch { /* The app took the map while this loaded, and draws the picture itself. */ }
      }, { once: true, signal: controller.signal });
      more.src = config.streets.wide[dark ? "dark" : "light"];
      boot.more = more;
    });

    var markers = [];
    function pricedPoints() {
      return markers.flatMap(function (marker) {
        var pin = marker.getElement();
        var box = pin.getBoundingClientRect();
        var x = box.left + box.width / 2;
        var y = box.top + box.height / 2;
        var top = document.elementFromPoint(x, y);
        if (!top || !pin.contains(top)) return [];
        var at = marker.getLngLat();
        return [{ kind: "pin", id: pin.dataset.venueId, x: x, y: y, lng: at.lng, lat: at.lat }];
      });
    }
    function removeMarkers() {
      markers.forEach((marker) => marker.remove());
      markers = [];
    }
    function show() {
      boot.loaded = true;
      if (window.__pubmaxMapBoot !== boot || !picture.naturalWidth) return;
      if (root.dataset.mapPreview !== "on") return void setTimeout(abandon);
      early.querySelectorAll(".mapEarlyButton").forEach(function (button) {
        var pin = button.cloneNode(true);
        pin.removeAttribute("style");
        pin.classList.add("mapEarlyOnMap");
        pin.querySelector("[elementtiming]")?.removeAttribute("elementtiming");
        markers.push(
          new engine.Marker({ element: pin })
            .setLngLat([Number(button.dataset.lng), Number(button.dataset.lat)])
            .addTo(map),
        );
      });
      host.style.visibility = "";
      root.dataset.mapBoot = "shown";
      root.dataset.mapPreview = "markers";
      try { performance.mark("pubmax:map-boot-shown"); } catch {}
      new MutationObserver(function (_records, observer) {
        if (root.dataset.mapBoot) return;
        observer.disconnect();
        if (window.__pubmaxMapBoot === boot) abandon();
      }).observe(root, { attributes: true, attributeFilter: ["data-map-boot"] });
      var probe = Object.assign(pricedPoints, { priced: pricedPoints, frame: pricedPoints });
      window.__pubmaxPaintedMapTapPoints = probe;
      controller.signal.addEventListener("abort", function () {
        removeMarkers();
        if (window.__pubmaxPaintedMapTapPoints === probe) delete window.__pubmaxPaintedMapTapPoints;
      }, { once: true });
      pubs.then(function (result) {
        if (!result) return;
        result.drawBakedOpeningPubs(map, dark, controller.signal, function (hold) {
          boot.hold = hold;
          removeMarkers();
          host.style.pointerEvents = "auto";
          root.dataset.mapBoot = "pubs";
          root.dataset.mapPreview = "done";
          requestAnimationFrame(() => requestAnimationFrame(finishPubs));
          // The app cannot take this map over without the live style, and it is on another host.
          fetch(config.styles[dark ? "dark" : "light"]).then((res) => res.arrayBuffer()).catch(() => {});
          performance.mark(config.doneMark);
        });
      }).catch(() => finishPubs());
    }
    var styleLoaded = false;
    var mapLoaded = false;
    var shown = false;
    function showOnce() {
      if (shown) return;
      shown = true;
      show();
    }
    function attachStreets() {
      if (!boot.map || !styleLoaded || !picture.naturalWidth || map.getSource("streets")) return false;
      try {
        drawStreets("streets", picture, streets.rect, map.getLayer("pubs-point") ? "pubs-point" : undefined);
        return true;
      } catch {
        return false;
      }
    }
    map.once("style.load", function () {
      styleLoaded = true;
      if (picture.complete && picture.naturalWidth) attachStreets();
    });
    if (!picture.complete) {
      picture.addEventListener("load", function () {
        if (!boot.map || !picture.naturalWidth) return;
        if (attachStreets() && mapLoaded) map.once("render", showOnce);
      }, { once: true, signal: controller.signal });
    }
    map.once("load", function () {
      boot.loaded = true;
      mapLoaded = true;
      if (map.getSource("streets")) showOnce();
      else if (picture.complete && picture.naturalWidth && attachStreets()) map.once("render", showOnce);
    });
  }

  function whenParsed(engine) {
    if (document.readyState !== "loading") return start(engine);
    document.addEventListener("DOMContentLoaded", function () {
      try { start(engine); } catch { abandon(); }
    }, { once: true });
  }

  afterPrices(function () {
    if (window.__pubmaxMapBoot !== boot) return;
    var pending = openEngine();
    preloadModule(config.pubs);
    fetch(config.worker, { mode: "same-origin", priority: "high", signal: controller.signal })
      .then((res) => res.blob()).catch(() => {});
    pubs = import(config.pubs).then(function (mod) {
      if (!mod || typeof mod.drawBakedOpeningPubs !== "function") return null;
      boot.pubsPaint = new Promise(function (resolve) { finishPubs = resolve; });
      return mod;
    }).catch(() => null);
    pending.then(whenParsed).catch(abandon);
  });
})();
