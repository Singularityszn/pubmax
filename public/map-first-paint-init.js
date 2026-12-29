(function () {
  var firstPinsSeen = false;
  try {
    firstPinsSeen = window.localStorage.getItem("pubmax:first-pins-seen:v1") === "1";
  } catch {}
  var manifestRevision = "local";
  try {
    var scriptUrl = document.currentScript && new URL(document.currentScript.src, window.location.href);
    if (scriptUrl && scriptUrl.searchParams.get("v")) {
      manifestRevision = scriptUrl.searchParams.get("v");
    }
  } catch {}
  // The map and its shard warmup check permission independently. Share only
  // the first granted fix, whichever starts first, for at most one GPS timeout.
  var openingRead;
  var firstReader;
  function forgetRead() {
    openingRead = undefined;
    delete window.__pubmaxShareOpeningRead;
  }
  window.__pubmaxShareOpeningRead = function (reader, read) {
    if (!openingRead) {
      firstReader = reader;
      openingRead = read();
      setTimeout(forgetRead, 2_000);
    }
    var result = openingRead;
    if (reader !== firstReader) forgetRead();
    return result;
  };
  window.addEventListener("pagehide", forgetRead, { once: true });

  var startWarm = function () {
  var nav = navigator;
  var conn = nav && nav.connection;
  if (
    conn &&
    (conn.saveData === true ||
      conn.effectiveType === "slow-2g" ||
      conn.effectiveType === "2g")
  ) {
    return;
  }
  // The manifest is always eager. Once it answers, warm only cells that match
  // the opening camera. This preserves location-first loading while allowing
  // the cell response to overlap React and MapLibre startup.
  var manifestPath = "/data/venues_slim.manifest.json";
  var manifestRequestPath = manifestPath + "?v=" + encodeURIComponent(manifestRevision);
  var json = new Map();
  window.__pubmaxMapWarm = { json: json };
  var activeRevision = manifestRevision;
  function validManifest(manifest) {
    return Boolean(manifest && Array.isArray(manifest.shards));
  }
  var manifestWarm = fetch(manifestRequestPath, { cache: "force-cache" }).then(function (response) {
    if (!response.ok) throw new Error("HTTP " + response.status);
    return response.json().then(function (manifest) {
      if (
        manifestRevision === "local" ||
        (validManifest(manifest) && manifest.revision === manifestRevision)
      ) {
        return manifest;
      }
      return fetch(manifestRequestPath, { cache: "no-store" }).then(function (freshResponse) {
        if (!freshResponse.ok) throw new Error("HTTP " + freshResponse.status);
        return freshResponse.json().then(function (fresh) {
          if (!validManifest(fresh) || typeof fresh.revision !== "string" || !fresh.revision.trim()) {
            throw new Error("stale map manifest");
          }
          activeRevision = fresh.revision;
          return fresh;
        });
      });
    });
  });
  json.set(manifestPath, manifestWarm);
  function validLocation(value) {
    return (
      value &&
      Number.isFinite(value.lat) &&
      Number.isFinite(value.lng) &&
      value.lat >= -90 &&
      value.lat <= 90 &&
      value.lng >= -180 &&
      value.lng <= 180
    );
  }
  function resolveOpeningLocation() {
    var fallback = { lat: 51.52, lng: -0.12 };
    if (!nav.geolocation) {
      return Promise.resolve(fallback);
    }
    function readCurrentLocation() {
      return new Promise(function (resolve) {
        function settle(value) { resolve(value); }
        try {
          try { window.sessionStorage.removeItem("pubmax:tab-view:v1"); window.sessionStorage.setItem("pubmax:tab-location-asked:v1", "1"); } catch { /* Storage may be blocked. */ }
          try { window.localStorage.setItem("pubmax:map-opens-on-london:v1", "0"); } catch { /* Storage may be blocked. */ }
          try {
            window.__pubmaxMapLocationExposed = true;
            window.dispatchEvent(new Event("pubmax:map-location-exposure"));
          } catch { /* Exposure signalling never changes the location request. */ }
          nav.geolocation.getCurrentPosition(
            function (position) {
              try {
                var location = {
                  lat: position && position.coords && position.coords.latitude,
                  lng: position && position.coords && position.coords.longitude,
                  accuracy: position && position.coords && position.coords.accuracy,
                };
                settle(validLocation(location) ? location : null);
              } catch { settle(null); }
            },
            function () { settle(null); },
            { enableHighAccuracy: false, timeout: 2_000, maximumAge: 60_000 },
          );
        } catch { settle(null); }
      });
    }
    if (!nav.permissions || typeof nav.permissions.query !== "function") {
      return Promise.resolve(fallback);
    }
    return nav.permissions.query({ name: "geolocation" }).then(function (permission) {
      if (permission && permission.state === "granted") {
        var share = window.__pubmaxShareOpeningRead;
        var fix = share ? share("warm", readCurrentLocation) : readCurrentLocation();
        return fix.then(function (location) { return location || fallback; });
      }
      return fallback;
    }).catch(function () { return fallback; });
  }
  void manifestWarm.then(function (manifest) {
    if (!manifest || !Array.isArray(manifest.shards)) return;
    return resolveOpeningLocation().then(function (location) {
      if (!location) return;
      var zoom = 15;
      var scale = 512 * Math.pow(2, zoom);
      var longitudeDelta = (Math.max(window.innerWidth, 1) * 180) / scale;
      var latitudeDelta = (Math.max(window.innerHeight, 1) * 180 * 1.4) / scale;
      var bounds = {
        west: location.lng - longitudeDelta,
        south: Math.max(-85, location.lat - latitudeDelta),
        east: location.lng + longitudeDelta,
        north: Math.min(85, location.lat + latitudeDelta),
      };
      manifest.shards.forEach(function (shard) {
        if (!Array.isArray(shard.bbox) || shard.bbox.length !== 4) return;
        // A first visit opens on the core (lib/slimShards.ts deferSpatial),
        // so the map has read it before this warm starts.
        if (!firstPinsSeen && shard.core) return;
        var minLng = shard.bbox[0];
        var minLat = shard.bbox[1];
        var maxLng = shard.bbox[2];
        var maxLat = shard.bbox[3];
        if (
          minLng > bounds.east ||
          maxLng < bounds.west ||
          minLat > bounds.north ||
          maxLat < bounds.south
        ) return;
        var hashed = typeof shard.rowsHash === "string" && /^[a-f0-9]{16}$/.test(shard.rowsHash);
        var shardPath = hashed
          ? shard.url + "?h=" + shard.rowsHash
          : activeRevision === "local"
          ? shard.url
          : shard.url + "?v=" + encodeURIComponent(activeRevision);
        var warm = fetch(shardPath, { cache: "force-cache" }).then(function (response) {
          if (!response.ok) throw new Error("HTTP " + response.status);
          return response.json().then(function (payload) {
            if (
              hashed
                ? !payload || payload.hash !== shard.rowsHash || !Array.isArray(payload.rows)
                : activeRevision !== "local" &&
                  (!payload || payload.revision !== activeRevision || !Array.isArray(payload.rows))
            ) {
              throw new Error("stale map shard");
            }
            return payload;
          });
        });
        json.set(shard.url, warm);
        json.set(shardPath, warm);
        void warm.catch(function () {
          if (json.get(shard.url) === warm) json.delete(shard.url);
          if (json.get(shardPath) === warm) json.delete(shardPath);
        });
      });
    });
  }).catch(function () {
    if (json.get(manifestPath) === manifestWarm) json.delete(manifestPath);
  });
  };
  if (firstPinsSeen || window.__pubmaxFirstPinsReady) startWarm();
  else window.addEventListener("pubmax:first-pins", startWarm, { once: true });
})();
