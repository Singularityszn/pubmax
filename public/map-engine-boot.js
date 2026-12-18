// The map engine, started by the map document (components/map/MapEngineBoot.tsx).
//
// A cold first visit on a phone already shows the opening streets as a picture
// and the first prices as buttons (components/map/MapOpeningEarly.tsx). This
// builds the real map under them while the app's JavaScript is still arriving:
// the engine and its worker start, the engine draws that same picture from the
// same camera, and the prices become markers on it. The canvas then adopts this
// map instead of building a second one (components/map/canvas/bootMap.ts) and
// gives it the basemap style. Every other visit opens as it did before.
(function () {
  var root = document.documentElement;
  var config;
  try {
    config = JSON.parse(document.currentScript.dataset.config);
  } catch {
    return;
  }
  if (root.dataset.mapPreview !== "on" || root.dataset.mapGround !== "on" || location.search) return;
  var dark = root.dataset.theme === "dark";
  var picture = new Image();
  picture.fetchPriority = "high";
  picture.src = config.streets[dark ? "dark" : "light"];
  // Let the worker follow the streets, before the rest of the app scripts.
  var worker = document.createElement("link");
  worker.rel = "modulepreload";
  worker.href = config.worker;
  document.head.append(worker);
  var controller = new AbortController();
  var pubs = Promise.all([
    import(config.pubs),
    fetch(config.core, { priority: "high", signal: controller.signal }).then((res) => res.ok ? res.json() : null),
  ]).catch(() => null);
  // A direct child of <body>, which hydration leaves alone. Layer 21 is over
  // the loading paper and under the price buttons and the toolbar
  // (components/map/mapOpeningPreview.css).
  var host = document.createElement("div");
  host.className = "mapBoot";
  host.style.cssText = "position:fixed;inset:0;z-index:21;visibility:hidden;pointer-events:none";
  document.body.append(host);
  var boot = { host: host, map: null, loaded: false, picture: picture, controller: controller };
  window.__pubmaxMapBoot = boot;

  function abandon() {
    controller.abort();
    var map = boot.map;
    boot.map = null;
    if (window.__pubmaxMapBoot === boot) delete window.__pubmaxMapBoot;
    delete root.dataset.mapBoot;
    if (map) map.remove();
    host.remove();
  }

  function start(engine) {
    // The price buttons are in the document by now, though React may not have
    // moved them into place yet. No buttons for this screen, a canvas that got
    // there first or a preview that has stood down: no map.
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
    engine.setWorkerCount(1);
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
      // The answer the canvas gives once its own pins are painted
      // (components/map/canvas/paintedPinProbe.ts), given here for these.
      var probe = Object.assign(pricedPoints, { priced: pricedPoints, frame: pricedPoints });
      window.__pubmaxPaintedMapTapPoints = probe;
      controller.signal.addEventListener("abort", function () {
        removeMarkers();
        if (window.__pubmaxPaintedMapTapPoints === probe) delete window.__pubmaxPaintedMapTapPoints;
      }, { once: true });
      // Only the complete scene can start the app's painted-price watcher.
      pubs.then(function (result) {
        if (!result || !result[1] || (config.revision && result[1].revision !== config.revision)) return;
        result[0].drawOpeningPubs(map, result[1], dark, controller.signal, function () {
          removeMarkers();
          host.style.pointerEvents = "auto";
          root.dataset.mapBoot = "pubs";
          root.dataset.mapPreview = "done";
          performance.mark(config.doneMark);
        });
      }).catch(() => { /* Keep the buttons until the app takes over. */ });
    }
    // The first frame that has drawn the streets.
    map.once("load", show);
  }

  // This runs while the document is still arriving, and the buttons with it.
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

  (window.__pubmaxMapEngine ??= import(config.engine)).then(whenParsed).catch(abandon);
})();
