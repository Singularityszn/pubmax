// The map engine, started by the map document (components/map/MapEngineBoot.tsx).
//
// A cold first visit on a phone already shows the opening streets as a picture
// and the first prices as buttons (components/map/MapOpeningEarly.tsx). This
// builds the real map under them while the app's JavaScript is still arriving:
// the engine and its worker start, the engine draws that same picture from the
// same camera, and the prices become markers on it. Then it draws the discs the
// app's own first frame draws, from the pubs and the layers the document hands
// it, and they take the markers' place. The canvas then adopts this map instead
// of building a second one (components/map/canvas/bootMap.ts) and gives it the
// basemap style. Every other visit opens as it did before.
(function () {
  var root = document.documentElement;
  var config;
  try {
    config = JSON.parse(document.currentScript.dataset.config);
  } catch {
    return;
  }
  if (root.dataset.mapPreview !== "on" || root.dataset.mapGround !== "on") return;
  var pins = config.pins;
  var theme = root.dataset.theme === "dark" ? "dark" : "light";
  // The head has asked for this picture already (public/theme-init.js).
  var picture = new Image();
  picture.src = config.streets[theme];
  // A phone's link serves what was asked for first, and the app's scripts are
  // about to ask for all of it. The discs need the worker, so it is asked for
  // now. The engine then reads it from the cache.
  fetch(config.worker)
    .then(function (response) {
      return response.arrayBuffer();
    })
    .catch(function () {});
  // A direct child of <body>, which hydration leaves alone. Layer 21 is over
  // the loading paper and under the price buttons and the toolbar
  // (components/map/mapOpeningPreview.css).
  var host = document.createElement("div");
  host.className = "mapBoot";
  host.style.cssText = "position:fixed;inset:0;z-index:21;visibility:hidden;pointer-events:none";
  document.body.append(host);
  var boot = { host: host, map: null, loaded: false, picture: picture };
  window.__pubmaxMapBoot = boot;

  function abandon() {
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
    // The discs on this frame that say a price, as the canvas answers for its own.
    function pricedDiscs() {
      if (window.__pubmaxMapBoot !== boot || !map.getLayer(pins.figures)) return [];
      var box = host.getBoundingClientRect();
      return map.queryRenderedFeatures({ layers: [pins.figures], filter: pins.priced }).map(function (disc) {
        var at = disc.geometry.coordinates;
        var point = map.project(at);
        return { kind: "cluster", id: String(disc.properties.cluster_id), x: box.left + point.x, y: box.top + point.y, lng: at[0], lat: at[1] };
      });
    }
    // The pubs and the layers are the scene's own (components/map/MapEngineBoot.tsx).
    // Their colours arrive as CSS, with a strength after a slash where one is
    // see-through, and this theme's sheet says what they are. This style names
    // no glyph server, so the engine draws the figures with a font the phone has.
    function addDiscs() {
      var probe = document.createElement("span");
      host.append(probe);
      var pixel = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
      function colour(css) {
        var parts = css.split(" / ");
        probe.style.color = parts[0];
        pixel.clearRect(0, 0, 1, 1);
        pixel.fillStyle = getComputedStyle(probe).color;
        pixel.fillRect(0, 0, 1, 1);
        var rgb = pixel.getImageData(0, 0, 1, 1).data;
        return "rgba(" + rgb[0] + "," + rgb[1] + "," + rgb[2] + "," + (parts[1] || 1) + ")";
      }
      function resolved(value) {
        if (typeof value === "string") return value.indexOf("var(") === 0 ? colour(value) : value;
        if (Array.isArray(value)) return value.map(resolved);
        if (!value || typeof value !== "object") return value;
        var copy = {};
        for (var key in value) copy[key] = resolved(value[key]);
        return copy;
      }
      map.addSource("pubs", pins.source);
      pins.layers[theme].forEach(function (layer) {
        map.addLayer(resolved(layer));
      });
      probe.remove();
      // The frame that has drawn a priced disc: the discs take over from the
      // three markers, and that frame is the map's first painted price.
      map.on("render", function drawn() {
        if (window.__pubmaxMapBoot !== boot) return void map.off("render", drawn);
        if (!map.isSourceLoaded("pubs") || !pricedDiscs().length) return;
        map.off("render", drawn);
        clearMarkers();
        requestAnimationFrame(function () {
          if (window.__pubmaxMapBoot !== boot || document.visibilityState !== "visible" || !pricedDiscs().length) return;
          try {
            performance.mark(pins.paintedMark);
          } catch {}
          window.dispatchEvent(new Event(pins.paintedMark));
        });
      });
    }
    function clearMarkers() {
      markers.forEach(function (marker) {
        marker.remove();
      });
      markers = [];
    }
    function pricedPoints() {
      if (!markers.length) return pricedDiscs();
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
    function show() {
      boot.loaded = true;
      // Adopted before its first frame: the canvas opens it as it opens its own.
      if (window.__pubmaxMapBoot !== boot) return;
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
      root.dataset.mapPreview = "done";
      try {
        performance.mark(config.doneMark);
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
      var probe = Object.assign(pricedPoints, { priced: pricedPoints });
      window.__pubmaxPaintedMapTapPoints = probe;
      // The canvas's own pins take over in the frame they are revealed.
      window.addEventListener(
        config.revealEvent,
        function () {
          clearMarkers();
          if (window.__pubmaxPaintedMapTapPoints === probe) delete window.__pubmaxPaintedMapTapPoints;
          if (root.dataset.mapBoot) root.dataset.mapBoot = "adopted";
        },
        { once: true },
      );
      try {
        if (pins.source.data.features.length) addDiscs();
      } catch {}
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
