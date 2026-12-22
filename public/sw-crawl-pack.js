/*
 * PUBMAXXING crawl offline pack: saves the page of a plan and each stop of its
 * crawl, so they open with no signal.
 *
 * Loaded by public/sw.js via importScripts("/sw-crawl-pack.js?v=" + VERSION).
 * sw.js passes in its caches and answers offline requests from them, so this
 * file owns only the saving. If it fails to load, nothing is saved, the crawl
 * screen gets no answer and says so, and stops saved earlier still open.
 *
 *  - A stop is saved only when every stylesheet and script its page names is
 *    saved too. Without its scripts a page opens offline and then ends on the
 *    error screen.
 *  - The bound is a size, not a count of files: MAX_PACK_BYTES for the saved
 *    pages and their files together. Every pub page of one build names the same
 *    files, so those are stored once.
 *  - A pub that was merged into another answers with a redirect. Its page is saved
 *    under the address the crawl uses. A pub that is gone (404) is named in the
 *    answer, because another try cannot save it.
 *  - Pages and files are fetched without cookies, so the HTML is the page a
 *    stranger gets and no account is in it. The plan's page is its public
 *    preview. The member's own copy is in the page's storage, never in here.
 */
(function (scope) {
  "use strict";

  const PACK_MESSAGE = "pubmax:crawl-offline-pack";
  const PACK_RESULT = "pubmax:crawl-offline-pack-result";
  const MAX_PACK_STOPS = 12;
  const MAX_PAGES = 24;
  const MAX_PACK_BYTES = 12 * 1024 * 1024;
  const FILES_AT_ONCE = 6;
  // A saved stop younger than this is not fetched again, so reopening the crawl
  // screen all night costs one fetch per stop, not one per visit.
  const FRESH_FOR_MS = 6 * 60 * 60 * 1000;

  // The venue ids a crawl screen asked for: strings of the venue id shape only,
  // no repeats. Anything else in the message is ignored, so a page cannot steer
  // the worker at another path.
  function packVenueIds(data) {
    if (!data || data.type !== PACK_MESSAGE || !Array.isArray(data.venueIds)) return [];
    const ids = data.venueIds.filter((id) =>
      typeof id === "string" && /^[a-z0-9][a-z0-9-]{0,119}$/.test(id));
    return [...new Set(ids)].slice(0, MAX_PACK_STOPS);
  }

  // The one plan whose night this is, checked the same way.
  function packPlanId(data) {
    return typeof data?.planId === "string" && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(data.planId) ? data.planId : null;
  }

  // Every hashed build file the page names, in a tag or in its Flight payload,
  // which writes some names without the leading /_next/. Keyed by path: the same
  // file can appear with two ?dpl= values, and the hash already names its bytes.
  function pageFiles(html) {
    const files = new Map();
    for (const [, path, query = ""] of html.matchAll(
      /(?:\/_next\/|["'])static\/([\w~-][\w~./-]*\.(?:css|js))(\?dpl=[\w-]+)?(?=["'\\\s])/g,
    )) {
      const key = `/_next/static/${path}`;
      if (!path.includes("..") && !files.has(key)) files.set(key, `${key}${query}`);
    }
    // A noModule script never loads in a browser that runs a service worker.
    for (const [tag] of html.matchAll(/<script\b[^>]*\snomodule\b[^>]*>/gi)) {
      const src = /\ssrc="([^"?]+)/.exec(tag)?.[1];
      if (src) files.delete(src);
    }
    return files;
  }

  function create(deps) {
    const href = (path) => new URL(path, scope.location.origin).href;

    async function holdFile(cache, path, url) {
      if (await cache.match(href(path))) return true;
      const held = await deps.matchAsset(href(url)).catch(() => undefined);
      return deps.store(cache, href(path),
        held ?? await deps.fetch(new Request(href(url), { credentials: "omit", priority: "low" })));
    }

    async function holdFiles(cache, html) {
      const waiting = [...pageFiles(html)];
      let complete = waiting.length > 0;
      await Promise.all(Array.from({ length: FILES_AT_ONCE }, async () => {
        while (complete && waiting.length > 0) {
          const [path, url] = waiting.shift();
          if (!await holdFile(cache, path, url).catch(() => false)) complete = false;
        }
      }));
      return complete;
    }

    async function saveStop(pages, files, url) {
      const saved = await pages.match(url);
      if (saved && deps.ageMs(saved, Date.now()) < FRESH_FOR_MS && await holdFiles(files, await saved.text())) return undefined;
      const answer = await deps.fetch(new Request(url, {
        credentials: "omit",
        headers: { Accept: "text/html" },
        priority: "low",
      }));
      const type = answer.headers.get("content-type") ?? "";
      const moved = answer.redirected && !answer.url.startsWith(href("/pubs/"));
      if (!answer.ok || moved || !type.includes("text/html")) {
        void answer.body?.cancel().catch(() => {});
        return answer.status === 404 || answer.status === 410 ? "gone" : undefined;
      }
      // A browser refuses a redirected response for a page load, so a merged pub's page is stored as a plain one.
      const page = answer.redirected ? new Response(answer.body, answer) : answer;
      if (await holdFiles(files, await page.clone().text())) await pages.put(url, page);
      return undefined;
    }

    // Keep this crawl's stops first, then the newest others, while they fit.
    // Then drop every file that no kept page names.
    async function settle(pages, files, asked) {
      const held = new Map();
      for (const request of await files.keys()) held.set(new URL(request.url).pathname, request);
      const others = (await pages.keys()).map((request) => request.url).filter((url) => !asked.includes(url)).reverse();
      const kept = new Set();
      const used = new Set();
      let bytes = 0;
      for (const url of [...asked, ...others]) {
        const page = await pages.match(url);
        if (!page) continue;
        const html = await page.text();
        const names = [...pageFiles(html).keys()];
        let size = html.length;
        for (const name of names) {
          if (!used.has(name) && held.has(name)) size += (await (await files.match(held.get(name))).blob()).size;
        }
        if (kept.size === MAX_PAGES || bytes + size > MAX_PACK_BYTES || names.length === 0 || !names.every((name) => held.has(name))) {
          await pages.delete(url);
          continue;
        }
        bytes += size;
        kept.add(url);
        for (const name of names) used.add(name);
      }
      for (const [name, request] of held) if (!used.has(name)) await files.delete(request);
      return kept;
    }

    async function save(ids, planId) {
      const pages = await deps.caches.open(deps.pageCache);
      const files = await deps.caches.open(deps.fileCache);
      const asked = ids.map((id) => href(`/pubs/${id}`));
      const outcomes = [];
      const plan = planId ? href(`/plan/${planId}`) : null;
      if (plan) await saveStop(pages, files, plan).catch(() => undefined);
      for (const url of asked) {
        // One stop failing must not cost the others.
        outcomes.push(await saveStop(pages, files, url).catch(() => undefined));
      }
      const kept = await settle(pages, files, plan ? [plan, ...asked] : asked);
      return {
        planId, plan: kept.has(plan),
        saved: ids.filter((id, index) => kept.has(asked[index])),
        gone: ids.filter((id, index) => outcomes[index] === "gone"),
      };
    }

    // One pack at a time: settling one crawl must not drop files that another
    // is still storing.
    let last = Promise.resolve();
    return {
      onMessage(event) {
        const venueIds = packVenueIds(event.data);
        if (venueIds.length === 0) return;
        const planId = packPlanId(event.data);
        last = last.then(() => save(venueIds, planId)).catch(() => ({ planId, plan: false, saved: [], gone: [] }))
          .then((result) => { event.source?.postMessage({ type: PACK_RESULT, venueIds, ...result }); })
          .catch(() => undefined);
        event.waitUntil(last);
      },
    };
  }

  scope.crawlPack = { create };
})(self);
