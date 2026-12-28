// Canonical pre-paint boot: native/mobile entry, theme + view flags, splash,
// opening map preview, search gate, and cold-map face hold.
(function () {
  function readEntryCity(local) {
    var storedCity = local.getItem("pubmax:preferredCity:v1")?.trim().toLowerCase();
    if (!storedCity) return null;
    var enabledCities = window.document?.currentScript?.dataset.entryCities;
    if (!enabledCities) return undefined;
    return enabledCities.split(" ").includes(storedCity) ? storedCity : null;
  }

  function resumeNativeFirstRun(local, session) {
    var legacyRouted = local.getItem("pubmax:nativeFirstRun:routed:v1") === "1";
    var tourSeen =
      local.getItem("pubmax-tour-v2-done") === "1" ||
      local.getItem("pubmax-tour-v1-done") === "1";
    if (local.getItem("pubmax:nativeFirstRun:done:v2") === "1" || (legacyRouted && tourSeen)) return false;
    var unfinishedStep = local.getItem("pubmax:nativeFirstRun:step:v1");
    if (unfinishedStep === null && !legacyRouted) return false;
    session.setItem("pubmax:nativeFirstRun:handoff:v1", String(Date.now()));
    if (unfinishedStep === null) local.setItem("pubmax:nativeFirstRun:step:v1", "london");
    return true;
  }

  var pathname = window.location.pathname;
  var appEntry = pathname === "/app-entry";
  if (pathname !== "/" && !appEntry) return;
  var suffix = (window.location.search || "") + (window.location.hash || "");
  var destination;
  try {
    if (suffix) return;
    var capacitor = window.Capacitor;
    var native = capacitor?.isNativePlatform?.() === true;
    var standalone = !native && (
      window.navigator?.standalone === true || window.matchMedia?.("(display-mode: standalone)")?.matches
    );
    if (!native && !standalone) {
      if (appEntry) return;
      var isMobileViewport = window.matchMedia?.("(pointer: coarse)")?.matches === true &&
        Math.min(window.innerWidth, window.innerHeight) < 768;
      if (isMobileViewport) destination = "/map#explore";
      return;
    }

    var session = window.sessionStorage;
    var local = window.localStorage;
    if (!session || !local) return;
    if (!appEntry && session.getItem("pubmax:entryDecision:consumed:v1") === "1") return;

    var city = readEntryCity(local);
    if (native && resumeNativeFirstRun(local, session)) {
      session.setItem("pubmax:entryDecision:consumed:v1", "1");
      destination = "/onboarding";
      return;
    }
    if (city === undefined) return;

    session.removeItem("pubmax:nativeFirstRun:handoff:v1");
    session.setItem("pubmax:entryDecision:consumed:v1", "1");
    destination = (city && city !== "london" ? "/map/" + city : "/map") + "#explore";
  } catch {
  } finally {
    if (destination || appEntry) window.location.replace(destination || "/" + suffix);
  }
})();

(function () {
  try {
    var t = null;
    try { t = localStorage.getItem("pubmax-theme"); } catch {}
    if (t !== "light" && t !== "dark") {
      var night = false;
      try {
        var parts = new Intl.DateTimeFormat("en-GB", {
          timeZone: "Europe/London",
          hour: "2-digit",
          minute: "2-digit",
          hourCycle: "h23",
        }).formatToParts(new Date());
        var hour = 0;
        var minute = 0;
        for (var i = 0; i < parts.length; i++) {
          if (parts[i].type === "hour") hour = Number(parts[i].value);
          if (parts[i].type === "minute") minute = Number(parts[i].value);
        }
        var minutes = hour * 60 + minute;
        night = minutes >= 21 * 60 + 30 || minutes < 4 * 60;
      } catch {}
      if (night) {
        t = "dark";
        document.documentElement.dataset.nightTheme = "1";
      } else {
        t = window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
      }
    }
    document.documentElement.dataset.theme = t;
  } catch {}

})();

(function () {
  try {
    var capacitor = window.Capacitor;
    if (capacitor && typeof capacitor.isNativePlatform === "function" && capacitor.isNativePlatform() === true) return;
    var root = parseFloat(window.getComputedStyle(document.documentElement).fontSize);
    if (root / 16 >= 1.3) document.documentElement.setAttribute("data-text-scale", "large");
    else document.documentElement.removeAttribute("data-text-scale");
  } catch {}
})();

(function () {
  try {
    if (window.location.pathname !== "/") return;
    if (window.navigator.webdriver) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    if (window.sessionStorage.getItem("pubmax-splash-seen")) return;
    window.sessionStorage.setItem("pubmax-splash-seen", "1");
    document.documentElement.dataset.splash = "on";
  } catch {}
})();

(function () {
  try { window.localStorage.removeItem("pubmax:map-opening-location:v1"); } catch {}
})();

(function () {
  // Match freshRecord in lib/mapResume.ts without reading the saved pub rows.
  function hasFreshLondonView(maxAge) {
    var text = localStorage.getItem("map-resume:v2:london:view");
    if (!text) return false;
    var view;
    try { view = JSON.parse(text); } catch { return false; }
    if (view?.version !== 2 || view.cityId !== "london" || !Number.isFinite(view.savedAt)) return false;
    var age = Date.now() - view.savedAt;
    return age >= 0 && age <= maxAge;
  }

  // A link that carries only tags opens like the plain map (lib/mapLinkTags.ts).
  var tag = /(?!)/;
  var search = window.location.search;
  try {
    var source = document.currentScript?.dataset.mapLinkTag;
    if (source) tag = new RegExp(source);
    var tags = new URLSearchParams(search).keys();
    for (var tagKey = tags.next(); !tagKey.done && tag.test(tagKey.value); tagKey = tags.next());
    if (tagKey.done) search = "";
  } catch {}

  // The picture this browser kept of the map it is about to open (lib/lastMapPicture.ts).
  // It only loads here. public/map-engine-boot.js shows it, and ends it if the app never starts.
  // An upright phone has something better: prices that answer a tap from the first paint.
  function openLastMap(maxAge) {
    var root = document.documentElement;
    var last = null;
    try { last = JSON.parse(localStorage.getItem("pubmax:last-map-picture:v1")); } catch {}
    if (!last || last.w !== window.innerWidth || last.h !== window.innerHeight || last.theme !== root.dataset.theme) return;
    // The saved pubs a return visit draws first have the same limit (lib/mapResume.ts).
    var age = Date.now() - last.at;
    if (!(age >= 0 && age < maxAge)) return;
    var picture = new Image();
    picture.src = last.src;
    picture.style.cssText = "left:" + last.box[0] + "px;top:" + last.box[1] + "px;width:" + last.box[2] + "px;height:" + last.box[3] + "px";
    window.__pubmaxLastMap = { picture: picture, bearing: last.bearing };
  }
  function openPreview() {
    var path = window.location.pathname;
    if (path !== "/map" && path !== "/map/london") return;
    var keys = new URLSearchParams(search).keys();
    for (var key = keys.next(); !key.done; key = keys.next()) if (key.value !== "sel") return;
    var phone = window.innerWidth <= 440 && window.innerHeight <= 960;
    if (localStorage.getItem("pubmax:first-pins-seen:v1") === "1") {
      if (search || localStorage.getItem("pubmax:map-opens-on-london:v1") !== "1") return;
      if (sessionStorage.getItem("pubmax:tab-view:v1")) return;
      var maxAge = Number(document.currentScript?.dataset.mapResumeMaxAgeMs);
      if (!Number.isFinite(maxAge) || hasFreshLondonView(maxAge)) return;
      if (!phone || !window.matchMedia("(orientation: portrait)").matches) {
        if (path === "/map") openLastMap(maxAge);
        return;
      }
    }
    document.documentElement.dataset.mapPreview = "on";
    // The two pictures of the opening streets, and the screens each one covers (lib/mapOpeningSnapshot.ts).
    // A phone held sideways is short. It can turn upright before the app takes a wide map over.
    var wide = window.innerWidth > 640 && window.innerWidth <= 1920 && window.innerHeight >= 500 && window.innerHeight <= 1000;
    if (phone || wide) {
      document.documentElement.dataset.mapGround = wide ? "wide" : "on";
      var urls = document.currentScript?.dataset;
      var dark = document.documentElement.dataset.theme === "dark";
      var streetUrl = wide ? (dark ? urls?.streetsWideDark : urls?.streetsWideLight) : dark ? urls?.streetsDark : urls?.streetsLight;
      if (streetUrl && (wide || window.matchMedia("(orientation: portrait)").matches)) {
        var picture = new Image();
        picture.fetchPriority = "high";
        picture.src = streetUrl;
      }
    }
  }
  try { openPreview(); } catch {}

  try {
    var url = window.location;
    var plain = url.pathname === "/map" && (!url.hash || url.hash === "#explore");
    var keys = new URLSearchParams(url.search).keys();
    for (var key = keys.next(); !key.done; key = keys.next()) {
      if (key.value !== "q" && !tag.test(key.value)) plain = false;
    }
    if (!plain) document.documentElement.dataset.mapSearch = "off";
  } catch {}
})();

(function () {
  try {
    var capacitor = window.Capacitor;
    if (capacitor && typeof capacitor.isNativePlatform === "function" && capacitor.isNativePlatform() === true) return;
    var path = window.location.pathname;
    if (path !== "/map" && path.indexOf("/map/") !== 0) return;
    if (localStorage.getItem("pubmax:first-pins-seen:v1") === "1") return;
    document.documentElement.dataset.faceHold = "on";
  } catch {}
})();

(function () {
  // Vibes opens on its walk. This browser may know more: the nights it showed last time keep their
  // room, a signed-in visit with none drops the sign-in line, and one that cannot tell keeps the wait.
  // That is a session with no visit settled yet, or a chosen place that has its own start
  // (app/tonight/vibesWalks.css).
  try {
    if (window.location.pathname !== "/tonight") return;
    var root = document.documentElement;
    var read = function (key) { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } };
    var wait = read("pubmax:vibes-nights-wait")?.["top:upcoming"];
    var area = read("pubmax:map-chosen-area:v1");
    var session = function () {
      for (var at = 0; at < localStorage.length; at++) if (/^sb-.+-auth-token$/.test(localStorage.key(at))) return true;
    };
    if (wait?.count > 0 && wait.height > 0) root.style.setProperty("--vibes-nights-hold", wait.height + "px");
    if ((area?.kind ? area.kind !== "near-me" && (area.kind !== "city" || area.cityId !== "london")
      : localStorage.getItem("pubmax:destination-intent:v1")) || (!wait && session())) root.dataset.vibesHold = "wait";
    else if (wait) root.dataset.vibesHold = wait.count > 0 ? "nights" : "in";
  } catch {}
})();
