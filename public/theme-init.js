// The decisions that have to land BEFORE FIRST PAINT, in the order they matter:
// the native shell's entry route, then the theme and view flags, then the
// landing-only aperture splash. These bytes are canonical source: the root
// layout inlines them and carries its request nonce when present, and the
// static /app-entry document inlines them as a CDN document.
//
// Everything here is a no-flash guarantee of some kind: the page never shows
// the wrong theme, and the shell never shows a route it is about to leave. One
// canonical file keeps these decisions together: a second pre-paint script
// cost every web route a fetch for a decision only the shell uses (see the
// entry block below).
//
// Keep the theme half in sync with the ThemeToggle storage key ("pubmax-theme").
// ---------------------------------------------------------------------------
// THE SHELL'S ENTRY DECISION, FIRST, BEFORE ANY OF THE THEME WORK BELOW.
//
// Native binaries and installed PWAs open /app-entry. Earlier versions
// open the root. Both documents pass the enabled cities on this script tag,
// so the initial map can use the stored city without loading React first.
// __tests__/nativeShellEntry.test.ts executes this decision before React loads.
(function () {
  function readEntryCity(local) {
    var storedCity = local.getItem("pubmax:preferredCity:v1")?.trim().toLowerCase();
    if (!storedCity) return null;
    var enabledCities = window.document?.currentScript?.dataset.entryCities;
    // A cached document may still use the script tag from a previous release.
    if (!enabledCities) return undefined;
    return enabledCities.split(" ").includes(storedCity) ? storedCity : null;
  }

  function resumeNativeFirstRun(local, session) {
    // Older releases used the routed mark when a journey began and the tour
    // mark when it finished. The routed mark alone still means resume.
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
    // The root owns explicit links and auth callbacks, including their fragments.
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
      if (isMobileViewport) {
        destination = "/map#explore";
      }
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
    // The root's React fallback can decide when the bridge or storage fails.
  } finally {
    if (destination || appEntry) window.location.replace(destination || "/" + suffix);
  }
})();

// ---------------------------------------------------------------------------
// The theme, and the two view flags that ride with it.
// ---------------------------------------------------------------------------
(function () {
  try {
    // Storage that refuses the read (blocked site data, some private modes)
    // means no stored choice, not no theme: the night rule still runs.
    var t = null;
    try {
      t = localStorage.getItem("pubmax-theme");
    } catch {}
    if (t !== "light" && t !== "dark") {
      // With no choice, London's night (21:30 to 03:59) is dark, then the OS
      // decides. The same rule and the same two numbers as
      // lib/themePreference.ts (isNightThemeTime).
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
        t = window.matchMedia("(prefers-color-scheme: dark)").matches
          ? "dark"
          : "light";
      }
    }
    document.documentElement.dataset.theme = t;
  } catch {}

  // Legacy Mode: larger type / higher contrast / stronger focus rings / forced
  // reduced motion, for older and low-vision users (issue #28). Same no-flash
  // pattern as the theme above — read before paint so there is no flash of
  // small/low-contrast type before this attribute lands. Keep in sync with the
  // LegacyToggle storage key ("pubmax-legacy").
  try {
    var legacy = localStorage.getItem("pubmax-legacy");
    if (legacy === "1") {
      document.documentElement.dataset.legacy = "1";
    }
  } catch {}

  // View Mode (Lock-In / Ledger): a view layer over one data stream. Applied
  // no-flash before paint like the flags above. Ledger IS the heritage view, so
  // it also drives data-legacy (the same key/attribute as Legacy Mode) — never a
  // second accessibility flag. Default is Lock-In. Keep in sync with
  // lib/viewMode.ts (keys "pubmax-mode" / "pubmax-legacy").
  try {
    var mode = localStorage.getItem("pubmax-mode");
    if (mode !== "lock-in" && mode !== "ledger") {
      mode = localStorage.getItem("pubmax-legacy") === "1" ? "ledger" : "lock-in";
    }
    document.documentElement.dataset.mode = mode;
    if (mode === "ledger") {
      document.documentElement.dataset.legacy = "1";
    }
  } catch {}
})();

// The browser's own text size. A reader who sets a larger default font gets
// the same large-text shapes the native shell publishes from the OS size
// (lib/nativeTextScale.ts): the phone tab bar shows its icons alone instead of
// breaking "Explore" and "Tonight" inside the word (design review, 6 Nov 2026),
// and the consent card, Social head, profile grids and day chips take their
// large-text layout. The root font is the reader's default, because no
// stylesheet sets it. 1.3 is LARGE_TEXT_SCALE_FLOOR. The shell publishes its
// own scale.
(function () {
  try {
    var capacitor = window.Capacitor;
    if (capacitor && typeof capacitor.isNativePlatform === "function" && capacitor.isNativePlatform() === true) return;
    var root = parseFloat(window.getComputedStyle(document.documentElement).fontSize);
    if (root / 16 >= 1.3) document.documentElement.setAttribute("data-text-scale", "large");
    else document.documentElement.removeAttribute("data-text-scale");
  } catch {}
})();

// Aperture splash eligibility. This used to live in splash-init.js, a second
// render-blocking request on every route for a decision only the landing uses.
// It shares this pre-paint file so the overlay still never flashes and other
// routes pay no extra request.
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

// Retire the old precise location independently of route and preview eligibility.
(function () {
  try { window.localStorage.removeItem("pubmax:map-opening-location:v1"); } catch {}
})();

// The opening prices on /map (lib/mapOpeningPreview.ts). The prerendered map
// document carries the discs its first frame will draw, and they may only show
// where that first frame is the one they were drawn for: a COLD FIRST VISIT
// (no first-pins mark, the same flag that keeps the map on its eager cell),
// at /map or /map/london with no query but a shared pub (`sel`). Any other key
// names another view. A shared pub opens on the same camera and moves after
// load, and the preview stands down at that move. Decided here, before paint,
// so the preview never flashes on a visit it does not belong to. Keep the keys
// in sync with lib/performanceMarks.ts (FIRST_PINS_SEEN_KEY).
(function () {
  try {
    var path = window.location.pathname;
    if (path !== "/map" && path !== "/map/london") return;
    var keys = new URLSearchParams(window.location.search).keys();
    for (var key = keys.next(); !key.done; key = keys.next()) if (key.value !== "sel") return;
    if (localStorage.getItem("pubmax:first-pins-seen:v1") === "1") return;
    document.documentElement.dataset.mapPreview = "on";
    // The picture of the opening streets under those prices covers a phone
    // up to 440 x 960 CSS px, with its camera padded to the free map
    // (lib/mapOpeningSnapshot.ts, MAP_OPENING_SNAPSHOT_MAX_VIEWPORT). Decided
    // here rather than in a media query, because the screen is only cut at
    // named breakpoints.
    if (window.innerWidth <= 440 && window.innerHeight <= 960) {
      document.documentElement.dataset.mapGround = "on";
      // Request just this theme's picture before the app scripts take the link.
      var urls = document.currentScript?.dataset;
      var streetUrl = document.documentElement.dataset.theme === "dark" ? urls?.streetsDark : urls?.streetsLight;
      if (streetUrl && window.matchMedia("(orientation: portrait)").matches) {
        var picture = new Image();
        picture.fetchPriority = "high";
        picture.src = streetUrl;
      }
    }
  } catch {}
})();

// The early search box on /map (components/map/MapOpeningSearch.tsx) stays
// hidden unless this link opens the plain map or a search. Any other link can
// open a sheet, which takes the focus and loses what a person types. An app
// navigation from another page also keeps it hidden.
(function () {
  try {
    var url = window.location;
    var plain = url.pathname === "/map" && (!url.hash || url.hash === "#explore");
    var keys = new URLSearchParams(url.search).keys();
    for (var key = keys.next(); !key.done; key = keys.next()) {
      if (!/^(q|utm_\w+|fbclid|gclid)$/.test(key.value)) plain = false;
    }
    if (!plain) document.documentElement.dataset.mapSearch = "off";
  } catch {}
})();

// The display and body faces on a cold map visit (lib/faceHold.ts). Both use
// display: optional, so on a cold phone they land seconds after the 100 ms
// block and this visit paints their matched fallbacks anyway, while their
// bytes share the wire with the map code at the highest priority. The same
// cold flag as the preview above holds them on those fallbacks, so nothing
// asks for them before the pins. The page warms them after the pins, and
// releases them when the reader leaves the map. The native shell is never held:
// its document lives for days and its first run caches the faces on onboarding.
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
