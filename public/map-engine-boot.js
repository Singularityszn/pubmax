// Start one map on the opening street image. React adopts it in bootMap.ts.
(function () {
  var root = document.documentElement;
  var config;
  try {
    config = JSON.parse(document.currentScript.dataset.config);
  } catch {
    return;
  }

  function openEngine() {
    // Start the shared code alongside the entry, before the browser can
    // discover it from the entry's import statements.
    if (!window.__pubmaxMapEngine && config.shared) {
      var preload = document.createElement("link");
      preload.rel = "modulepreload";
      preload.href = config.shared;
      document.head.append(preload);
    }
    var pending = window.__pubmaxMapEngine ??= import(config.engine).catch(function (error) {
      if (window.__pubmaxMapEngine === pending) delete window.__pubmaxMapEngine;
      throw error;
    });
    return pending;
  }
  function warmEngine() {
    openEngine().catch(function () {});
  }
  // The opening prices wait for the rest of their streamed HTML, so the map's
  // files start once the prices show, with the engine first: the pins wait on it.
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

  // Without a map built here, the app's own map reuses this engine. A return
  // visit shows no opening prices, and its engine is usually in the cache.
  if (root.dataset.mapPreview !== "on") return warmEngine();
  if (root.dataset.mapGround !== "on" || location.search) return afterPrices(warmEngine);

  // When an initial app script fails offline, React cannot offer its retry.
  // Only restart an untouched opening screen when the connection comes back.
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
      // A network interface can be online before the map is reachable.
      var request = new AbortController();
      function cancel() { request.abort(); }
      recovery.signal.addEventListener("abort", cancel);
      var timeout = setTimeout(cancel, 5000);
      var response;
      try {
        response = await fetch(originalUrl, {
          method: "HEAD", cache: "no-store", redirect: "error", signal: request.signal,
        });
      } catch {
        // Keep the opening prices through outages and sign-in redirects.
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
      } catch {
        // Do not reload if the browser cannot record the attempt.
      }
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
  picture.src = config.streets[dark ? "dark" : "light"];
  var controller = new AbortController();
  var pubs;
  // Keep the host outside the React tree until the app adopts it.
  var host = document.createElement("div");
  host.className = "mapBoot";
  host.style.cssText = "position:fixed;inset:0;z-index:21;visibility:hidden;pointer-events:none";
  document.body.append(host);
  var boot = { host: host, map: null, loaded: false, picture: picture, controller: controller };
  var pubsSettled = function () {};
  window.__pubmaxMapBoot = boot;

  function abandon() {
    controller.abort();
    pubsSettled();
    var map = boot.map;
    boot.map = null;
    if (window.__pubmaxMapBoot === boot) delete window.__pubmaxMapBoot;
    delete root.dataset.mapBoot;
    if (map) map.remove();
    host.remove();
  }

  function start(engine) {
    var early = document.querySelector(".mapEarly");
    if (
      !early ||
      getComputedStyle(early).display === "none" ||
      window.__pubmaxMapBoot !== boot ||
      root.dataset.mapPreview !== "on"
    ) {
      return abandon();
    }
    var view = config.view;
    var origin = engine.MercatorCoordinate.fromLngLat(view.center);
    var world = 512 * Math.pow(2, view.zoom);
    var rect = config.streets.rect;
    function corner(x, y) {
      return new engine.MercatorCoordinate(origin.x + x / world, origin.y + y / world).toLngLat().toArray();
    }
    engine.setWorkerUrl(config.worker);
    var map = new engine.Map({
      container: host,
      style: {
        version: 8,
        sources: {
          streets: {
            type: "image",
            url: picture.src,
            coordinates: [
              corner(rect.x, rect.y),
              corner(rect.x + rect.width, rect.y),
              corner(rect.x + rect.width, rect.y + rect.height),
              corner(rect.x, rect.y + rect.height),
            ],
          },
        },
        layers: [{ id: "streets", type: "raster", source: "streets", paint: { "raster-fade-duration": 0 } }],
      },
      center: view.center,
      zoom: view.zoom,
      pitch: view.pitch,
      bearing: view.bearing,
      fadeDuration: 0,
      pixelRatio: Math.min(window.devicePixelRatio || 1, config.maxPixelRatio),
      attributionControl: { compact: true, customAttribution: config.attribution },
    });
    boot.map = map;
    // Asked before the first draw: later, the answer waits for every draw sent.
    var gl = map.getCanvas().getContext("webgl2");
    var gpu = gl?.getExtension("WEBGL_debug_renderer_info");
    boot.renderer = gpu ? String(gl.getParameter(gpu.UNMASKED_RENDERER_WEBGL)) : "";
    // The processor shades every pixel itself, so it draws one for each CSS pixel.
    if (new RegExp(config.softwareRenderer, "i").test(boot.renderer)) map.setPixelRatio(1);
    map.setPadding(config.padding);
    map.once("remove", function () {
      boot.map = null;
      abandon();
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
      // Adopted before its first frame: the canvas opens it as it opens its own.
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
      // The picture and its buttons are now real MapLibre markers. The
      // handoff to the complete pin set still waits for the source to draw.
      root.dataset.mapPreview = "markers";
      try {
        performance.mark("pubmax:map-boot-shown");
      } catch {}
      // The app ends the hold when the reader leaves the map before the canvas
      // has taken this map over (components/map/MapOpeningPreview.tsx).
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
      // Only the complete scene can start the app's painted-price watcher.
      pubs.then(function (result) {
        if (!result) return;
        result[0].drawOpeningPubs(map, result[1], dark, controller.signal, function (hold) {
          boot.hold = hold;
          removeMarkers();
          host.style.pointerEvents = "auto";
          root.dataset.mapBoot = "pubs";
          root.dataset.mapPreview = "done";
          performance.mark(config.doneMark);
          pubsSettled();
        });
      }).catch(() => { /* Keep the buttons until the app takes over. */ });
    }
    map.once("load", show);
  }

  function whenParsed(engine) {
    if (document.readyState !== "loading") return start(engine);
    document.addEventListener(
      "DOMContentLoaded",
      function () {
        try {
          start(engine);
        } catch {
          abandon();
        }
      },
      { once: true },
    );
  }

  afterPrices(function () {
    if (window.__pubmaxMapBoot !== boot) return;
    var pending = openEngine();
    // Warm the immutable worker file alongside the engine. Only the worker
    // should parse it. Waiting for new Map() puts it behind the app scripts.
    fetch(config.worker, { mode: "same-origin", priority: "high", signal: controller.signal })
      .then((res) => res.blob()).catch(() => {});
    pubs = Promise.all([
      import(config.pubs),
      fetch(config.core, { priority: "high", signal: controller.signal }).then((res) => res.ok ? res.json() : null),
    ]).then(function (result) {
      if (!result[1] || (config.revision && result[1].revision !== config.revision)) return null;
      // Only this device's own work is left, so the app waits for it before it
      // takes the map over (components/map/canvas/bootMap.ts).
      boot.pubsDrawn = new Promise(function (resolve) { pubsSettled = resolve; });
      return result;
    }).catch(() => null);
    pending.then(whenParsed).catch(abandon);
  });
})();
