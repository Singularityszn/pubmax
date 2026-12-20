// The generic offline page must also work without React, a network or a map.
(() => {
  const store = "pubmax-offline-areas-v1";
  const direct = location.pathname === "/offline.html" && location.search === "?areas=1";
  if (!direct && (location.search || !["/", "/map", "/near"].includes(location.pathname))) return;
  const main = document.querySelector("main");
  const money = new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" });
  let generation = 0;

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function pubRow(pub) {
    if (!pub || typeof pub.name !== "string" || typeof pub.walk !== "string") return null;
    const walk = URL.canParse(pub.walk) ? new URL(pub.walk) : null;
    if (!walk || walk.origin !== "https://www.google.com" || walk.pathname !== "/maps/dir/" ||
        walk.searchParams.get("travelmode") !== "walking" || walk.searchParams.has("origin")) return null;
    const row = element("li");
    const link = element("a");
    link.href = walk.href;
    link.rel = "noreferrer";
    link.append(element("strong", pub.name), element("span", "Walk ↗"));
    link.setAttribute("aria-label", "Walking directions to " + pub.name);
    const price = pub.pint?.price;
    row.append(link, element("p", Number.isFinite(price) && price > 0 ? money.format(price) + " a pint" : "No listed pint"));
    if (typeof pub.address === "string" && pub.address) row.append(element("p", pub.address, "small"));
    return row;
  }

  async function publicData(path) {
    const response = await fetch(path + "?offline-area=1", {
      cache: "no-store", credentials: "omit", redirect: "error", referrerPolicy: "no-referrer",
      signal: AbortSignal.timeout(3000),
    });
    if (!response.ok || !response.headers.get("content-type")?.includes("json")) {
      await response.body?.cancel();
      return null;
    }
    return response.json();
  }

  async function currentPack(path) {
    const manifest = await publicData(path.replace(/\.json$/, ".manifest.json"));
    if (typeof manifest?.revision !== "string" || !manifest.revision) return null;
    if (typeof manifest.priceDatasetDigest === "string" && manifest.priceDatasetDigest) {
      return { revision: manifest.revision, identity: manifest.priceDatasetDigest };
    }
    return { revision: manifest.revision };
  }

  async function cityIdentity(path, revision) {
    const pack = await publicData(path);
    if (pack?.revision !== revision || !Array.isArray(pack.rows) || !pack.rows.length) return null;
    const bytes = new TextEncoder().encode(JSON.stringify(pack.rows));
    return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))).join(".");
  }

  function exclusive(task) {
    return navigator.locks ? navigator.locks.request(store, task) : task();
  }

  async function recheck(area, requests) {
    const { path } = area;
    if (!navigator.onLine || !area.pubs.length || !area.identity ||
        typeof path !== "string" || !/^\/data\/(?:cities\/[a-z-]+\/)?venues_slim\.json$/.test(path)) return area;
    if (!requests.has(path)) requests.set(path, currentPack(path).catch(() => null));
    const latest = await requests.get(path);
    if (!latest) return area;
    let identity = latest.identity;
    if (!identity && path.startsWith("/data/cities/") && latest.revision !== area.revision) {
      latest.rows ??= cityIdentity(path, latest.revision).catch(() => null);
      identity = await latest.rows;
    }
    if (!identity) return area;
    if (identity !== area.identity) return { ...area, pubs: [] };
    return latest.revision === area.revision ? area : { ...area, revision: latest.revision };
  }

  async function read(cache, key, requests) {
    const saved = await cache.match(key);
    const area = await saved?.json().catch(() => null);
    if (!area || typeof area.area !== "string" || !Array.isArray(area.pubs) ||
        !Number.isFinite(Date.parse(area.savedAt)) || !area.revision) return null;
    const next = await recheck(area, requests);
    if (next === area) return area;
    return exclusive(async () => {
      const held = await cache.match(key);
      const current = await held?.json().catch(() => null);
      if (current?.savedAt !== area.savedAt || current.revision !== area.revision || !current.pubs.length) return current;
      await cache.put(key, Response.json(next));
      return next;
    });
  }

  async function show() {
    const attempt = ++generation;
    if (!("caches" in window) || (!direct && !await caches.has(store))) return;
    const cache = await caches.open(store);
    const keys = (await cache.keys()).filter((key) => new URL(key.url).searchParams.has("area"));
    if (!keys.length && !direct && !main.classList.contains("saved")) return;
    const sections = [];
    const requests = new Map();
    const areas = await Promise.all(keys.map((key) => read(cache, key, requests)));
    for (const [index, area] of areas.entries()) {
      if (!area) continue;
      const key = keys[index];
      const section = element("section");
      section.append(element("h2", area.area + " · " + area.city));
      if (attempt !== generation) return;
      if (!area.pubs.length) {
        section.append(element("p", "The list changed. Save this area again."));
      } else {
        const when = new Date(area.savedAt).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
        const list = element("ul");
        list.append(...area.pubs.slice(0, 10).map(pubRow).filter(Boolean));
        section.append(element("p", "Saved " + when, "small"), list);
      }
      const remove = element("button", "Remove saved area");
      remove.addEventListener("click", async () => {
        try {
          await exclusive(() => cache.delete(key));
          await show();
          main.querySelector("h1").focus();
        } catch { remove.textContent = "Could not remove. Try again"; }
      });
      section.append(remove);
      sections.push(section);
    }
    if (attempt !== generation) return;
    document.title = "Saved pubs · PUBMAXX";
    const heading = element("h1", "Saved pubs");
    heading.tabIndex = -1;
    const back = element("a", "Back to the map");
    back.href = navigator.onLine ? "/map" : "/map?from=offline";
    main.className = "saved";
    const note = !sections.length ? "No saved areas." :
      areas.some((area) => area?.pubs.length) ? "Directions may need a signal." : null;
    main.replaceChildren(element("p", "PUBMAXX", "mark"), heading,
      ...(note ? [element("p", note)] : []), back, ...sections);
  }

  const refresh = () => { void show().catch(() => {}); };
  window.addEventListener("pageshow", refresh);
  window.addEventListener("online", refresh);
})();
