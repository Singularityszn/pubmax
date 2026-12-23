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
 *  - "/" answers only after the network stalls. "/" redirects
 *    some queries in proxy.ts, and the shelf keys it by path alone.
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

  // A page that never answers must not hold up the install.
  const OPEN_PAGE_ANSWER_MS = 1000;
  // A first map visit loads about half this many.
  const MAX_OPEN_PAGE_FILES = 160;

  // How many files earlier builds may keep once this build's own are counted:
  // build files, then the map engine and its pictures.
  const MAX_BUILD_FILES = 200;
  const MAX_MAP_FILES = 24;

  const AREA_CACHE = "pubmax-offline-areas-v1";
  const AREA_SCRIPT = "/offline-area.js?v=1";

  function askOpenPage(client, build) {
    return new Promise((resolve) => {
      const { port1, port2 } = new MessageChannel();
      const done = (urls) => {
        clearTimeout(timer);
        port1.close();
        resolve(Array.isArray(urls) ? urls : []);
      };
      const timer = setTimeout(done, OPEN_PAGE_ANSWER_MS);
      port1.onmessage = (event) => done(event.data?.urls);
      client.postMessage({ type: "pubmax:loaded-files", build }, [port2]);
    });
  }

  function create(deps) {
    // The build and map files the open pages of this build have loaded, at URLs
    // that name their own content. components/OfflineReady.tsx answers. No other
    // address a page names is ever fetched or stored.
    async function openPageFileUrls() {
      const pages = await scope.clients.matchAll({ type: "window", includeUncontrolled: true });
      const urls = new Set();
      for (const name of (await Promise.all(pages.map((page) => askOpenPage(page, deps.build)))).flat()) {
        let url;
        try {
          url = new URL(name);
        } catch {
          continue;
        }
        const immutable = url.origin === scope.location.origin && url.pathname.startsWith("/_next/static/");
        if (immutable || deps.isMapAsset(url)) urls.add(`${url.pathname}${url.search}`);
      }
      return [...urls].slice(0, MAX_OPEN_PAGE_FILES);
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

    async function afterStall(network) {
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
      // loaded the map's files before the worker could store them. On install
      // the worker stores the ones the shelved /map shell loads by itself, and
      // the ones the open page went on to load. They are still in the browser's
      // HTTP cache, so this normally costs no network. It has to happen INSIDE
      // the install event: Chromium compiles a script stored there at once and
      // keeps the bytecode, so the second visit need not compile it again.
      // Save-Data skips it, and /map then waits for the network as before.
      async holdMapAssets() {
        if (scope.navigator?.connection?.saveData) return;
        const shelved = await (await deps.caches.open(deps.shellCache)).match("/map");
        const named = shelved ? shellAssetUrls(await shelved.clone().text()) : new Set();
        for (const url of await openPageFileUrls().catch(() => [])) named.add(url);
        const cache = await deps.caches.open(deps.assetCache);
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
        let failed = false;
        void network.catch(() => { failed = true; });
        if (url.origin === scope.location.origin && url.pathname === "/app-entry" && !url.search) {
          const entry = await deps.matchShelf(url.href).catch(() => undefined);
          const age = Date.now() - Number(entry?.headers.get("x-pubmax-entry-saved"));
          if (entry?.ok && age >= 0 && age <= SHELL_FRESH_FOR_MS["/map"]) return entry;
          if (await afterStall(network)) return Response.redirect(new URL("/", url).href, 302);
          return undefined;
        }
        if (url.pathname === "/map") {
          const shelved = await freshShelf(url);
          const named = shelved ? shellAssetUrls(await shelved.clone().text()) : new Set();
          if (named.size > 0 && (await missingAssetUrls(named)).length === 0 && !failed) return shelved;
        }
        if (!(await freshShelf(url)) || !(await afterStall(network))) return undefined;
        return freshShelf(url);
      },
    };
  }

  scope.shelf = { create };
})(self);
