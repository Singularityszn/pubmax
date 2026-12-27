/*
 * PUBMAXXING early shelf answers: when a shelved shell may answer a navigation
 * before the network does.
 *
 * Loaded by public/sw.js via importScripts("/sw-shelf.js?v=" + VERSION). sw.js
 * passes in everything that touches its caches, so this file owns only the
 * rule. If it fails to load, every navigation is network-first and the offline
 * ladder in sw.js still answers when the network is down.
 *
 * A shelved shell answers early only while it is no older than its page's own
 * revalidate window (SHELL_FRESH_FOR_MS). Within one deploy the CDN may hand
 * out a copy that old. Across a deploy the shelf is older than the network:
 * the first return visit in that window shows the previous deploy's document
 * and its build-time prices, and its network answer refreshes the shelf.
 *
 *  - The static /app-entry document needs no other files. Reuse it for at
 *    most an hour. Its inline script reads the current city on every launch.
 *  - The plain /map shell answers at once, and only while Cache Storage holds
 *    every build file its own tags load, and it names at least one. Chunks the
 *    page loads later at run time are not checked: after a deploy, one the
 *    HTTP cache lost is asked of the new deploy, and a failed lazy chunk takes
 *    the one-shot reload in lib/deploymentSkewRecovery.ts. The document
 *    renders per deploy, not per visitor (app/map/page.tsx).
 *  - Bare "/" can use the same shortcut for this build's public home page.
 *    Its own script decides where to go. Queries can redirect in proxy.ts.
 *  - A /map document twin (a town, a share card) renders per request, so no
 *    CDN copy bounds its shelf's age. It always waits for the network.
 */
(function (scope) {
  "use strict";

  // A stalled navigation (weak or captive signal) may serve its shelved shell
  // after this long, while the live answer keeps loading. Healthy CDN-held
  // shells answer in well under a second.
  const NAVIGATION_NETWORK_TIMEOUT_MS = 4000;
  // Use the map's revalidation window for its static entry document too.
  const SHELL_FRESH_FOR_MS = {
    "/": 60 * 60 * 1000,
    "/map": 60 * 60 * 1000,
  };

  // The build files a document loads by itself: the hashed scripts and
  // stylesheets in its own tags, under their exact URLs. A noModule script
  // never loads in a browser that runs a service worker. Chunks the Flight
  // payload names but the first render never loads are left out, so the
  // worker never spends data on them.
  function shellAssetUrls(html) {
    const urls = new Set();
    for (const [tag] of html.matchAll(/<(?:script|link)\b[^>]*>/gi)) {
      if (/\snomodule\b/i.test(tag)) continue;
      const url = /\s(?:src|href)="(\/_next\/static\/[^"]+)"/.exec(tag)?.[1];
      if (url) urls.add(url.replaceAll("&amp;", "&"));
    }
    return urls;
  }

  // How many files earlier builds may keep once this build's own are counted:
  // build files, then the map engine and its pictures.
  const MAX_BUILD_FILES = 200;
  const MAX_MAP_FILES = 24;

  const AREA_CACHE = "pubmax-offline-areas-v1";
  const AREA_SCRIPT = "/offline-area.js?v=1";
  // The campaign keys read by lib/posthogClient.ts. Other queries may need a
  // server redirect (notably src=poster in proxy.ts) or a sign-in callback.
  const CAMPAIGN_KEYS = new Set(["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"]);

  function create(deps) {
    async function freshHome(url) {
      const version = new URL(scope.location.href).searchParams.get("v");
      if (!version || scope.registration.waiting || scope.registration.installing) return;
      const response = await freshShelf(url);
      if (!response || response.status !== 200 || response.redirected) return;
      if (response.url && response.url !== url.href) return;
      const policy = response.headers.get("cache-control") || "";
      if (!/^text\/html(?:;|$)/i.test(response.headers.get("content-type") || "") ||
          !/(?:^|,)\s*(?:public|s-maxage=3600)\s*(?:,|$)/i.test(policy) ||
          /no-cache/i.test(policy)) return;
      // Activation can carry a complete page and its files over from an older build.
      const html = await response.clone().text();
      if (/<html\b[^>]*\sdata-dpl-id="([^"]+)"/i.exec(html)?.[1] === version &&
          html.trimEnd().endsWith("</html>")) return response;
    }

    async function missingAssetUrls(named) {
      const held = new Set();
      for (const name of await deps.assetCacheNames()) {
        for (const request of await (await deps.caches.open(name)).keys()) {
          const url = new URL(request.url);
          held.add(`${url.pathname}${url.search}`);
        }
      }
      return [...named].filter((url) => !held.has(url));
    }

    function freshShelf(url) {
      const freshForMs = url.origin === scope.location.origin && !deps.isTwin(url)
        ? SHELL_FRESH_FOR_MS[url.pathname]
        : undefined;
      if (!freshForMs) return Promise.resolve(undefined);
      return deps.matchShelf(url.href).then((shelved) =>
        shelved?.ok && deps.ageMs(shelved, Date.now()) <= freshForMs ? shelved : undefined);
    }

    async function waitForStall(network) {
      let timer;
      const timedOut = await Promise.race([
        network.then(() => false, () => false),
        new Promise((resolve) => {
          timer = setTimeout(() => resolve(true), NAVIGATION_NETWORK_TIMEOUT_MS);
        }),
      ]);
      clearTimeout(timer);
      return timedOut;
    }

    return {
      areaScript(request, url) {
        if (url.pathname + url.search !== AREA_SCRIPT || request.cache === "no-store") return null;
        return deps.caches.match(AREA_SCRIPT, { cacheName: AREA_CACHE }).catch(() => null)
          .then((script) => script ?? deps.fetch(request));
      },

      async offlineArea(url) {
        if (url.origin !== scope.location.origin) return;
        const direct = url.pathname === "/offline.html" && url.search === "?areas=1";
        if (!direct && (url.search || !["/", "/map", "/near"].includes(url.pathname))) return;
        if (!await deps.caches.has(AREA_CACHE)) return;
        const cache = await deps.caches.open(AREA_CACHE);
        if (!(await cache.keys()).some((key) => new URL(key.url).searchParams.has("area"))) return;
        if (!await cache.match(AREA_SCRIPT)) return;
        return cache.match("/offline.html");
      },

      // The worker registers after the first visit's pins, so that visit
      // loaded the map's build files before the worker could store them. On
      // install the worker stores the ones the shelved /map shell loads by
      // itself. They are still in the browser's HTTP cache, so this normally
      // costs no network. Save-Data skips it, and /map then waits for the
      // network as before.
      async holdMapAssets() {
        if (scope.navigator?.connection?.saveData) return;
        const shelved = await (await deps.caches.open(deps.shellCache)).match("/map");
        if (!shelved) return;
        const cache = await deps.caches.open(deps.assetCache);
        const named = shellAssetUrls(await shelved.clone().text());
        // A file only an earlier build's cache holds is copied, because the next
        // trim may delete it there.
        await Promise.allSettled([...named].map(async (url) => {
          if (await cache.match(url)) return;
          await deps.store(cache, url, await deps.matchAsset(new URL(url, scope.location.origin).href) ?? await deps.fetch(url));
        }));
      },

      // Makes room by dropping earlier builds' files, the oldest build first.
      // It never deletes from this build's own cache. It runs at activation
      // alone: later, a newer build may be waiting with its files already
      // stored, and those are not old.
      async trimEarlierBuilds() {
        const names = await deps.assetCacheNames();
        const limits = [
          [MAX_BUILD_FILES, (url) => url.pathname.startsWith("/_next/static/")],
          [MAX_MAP_FILES, deps.isMapAsset],
        ];
        for (const [limit, belongs] of limits) {
          let room = limit;
          for (const name of names) {
            const cache = await deps.caches.open(name);
            const keys = (await cache.keys()).filter((key) => belongs(new URL(key.url)));
            if (name !== deps.assetCache) {
              await Promise.all(keys.slice(0, Math.max(0, keys.length - room)).map((key) => cache.delete(key)));
            }
            room = Math.max(0, room - keys.length);
          }
        }
        for (const name of names) {
          if (name === deps.assetCache) continue;
          if ((await (await deps.caches.open(name)).keys()).length === 0) await deps.caches.delete(name);
        }
      },

      // The shelved shell that may answer this navigation now, or undefined
      // when it must wait for the network.
      async earlyAnswer(url, network) {
        if (url.pathname === "/offline.html" && url.search === "?areas=1") return this.offlineArea(url);
        if (scope.navigator?.onLine === false) return;
        if (url.pathname === "/" && url.search &&
            (!url.searchParams.size || ![...url.searchParams.keys()].every((key) => CAMPAIGN_KEYS.has(key)))) return;
        // Both the build-file check and the ordinary fallback use one deadline.
        let deadline;
        const afterStall = (request) => deadline ??= waitForStall(request);
        let failed = false;
        void network.catch(() => { failed = true; });
        if (url.origin === scope.location.origin && url.pathname === "/app-entry" && !url.search) {
          const entry = await deps.matchShelf(url.href).catch(() => undefined);
          const age = Date.now() - Number(entry?.headers.get("x-pubmax-entry-saved"));
          if (entry?.ok && age >= 0 && age <= SHELL_FRESH_FOR_MS["/map"]) return entry;
          if (await afterStall(network)) return Response.redirect(new URL("/", url).href, 302);
          return undefined;
        }
        const home = url.href === scope.location.origin + "/";
        async function completeShell() {
          const shelved = home ? await freshHome(url) : await freshShelf(url);
          const named = shelved ? shellAssetUrls(await shelved.clone().text()) : new Set();
          if (named.size > 0 && (await missingAssetUrls(named)).length === 0 && !failed) return shelved;
        }
        if (home) {
          const stalled = afterStall(network);
          const quick = await Promise.race([completeShell().catch(() => undefined), stalled.then(() => undefined)]);
          if (quick) return quick;
          failed = true;
          if (!(await stalled)) return;
        } else if (url.pathname === "/map") {
          const quick = await completeShell();
          if (quick) return quick;
        }
        if (!(await freshShelf(url)) || !(await afterStall(network))) return undefined;
        return freshShelf(url);
      },
    };
  }

  // Next changes ?dpl on every release. These production filenames already name the bytes.
  function deploymentAsset(url) {
    if (url.origin !== scope.location.origin || !/^\?dpl=[\w-]+$/.test(url.search)) return false;
    return /^\/_next\/static\/chunks\/[a-z0-9_-]{13}\.(js|css)$/.test(url.pathname) ||
      /^\/_next\/static\/media\/[\w-]+\.[a-z0-9_-]{13}\.woff2$/.test(url.pathname);
  }

  async function sharedAsset(url, match) {
    if (!deploymentAsset(url)) return;
    const held = await match();
    if (!held?.url || held.redirected || held.status !== 200 || held.type !== "basic") return;
    const source = new URL(held.url);
    if (!deploymentAsset(source) || source.pathname !== url.pathname) return;
    if (!/(?:^|,)\s*immutable\s*(?:,|$)/i.test(held.headers.get("cache-control") || "")) return;
    const type = held.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
    if (url.pathname.endsWith(".css")) return type === "text/css" ? held : undefined;
    if (url.pathname.endsWith(".woff2")) return type === "font/woff2" ? held : undefined;
    if (type === "text/javascript" || type === "application/javascript") return held;
  }

  scope.shelf = { create, sharedAsset };
})(self);
