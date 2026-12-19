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

  async function currentRevision() {
    if (!navigator.onLine) return null;
    try {
      const response = await fetch("/data/venues_slim.manifest.json?offline-area=1", {
        cache: "no-store", credentials: "omit", redirect: "error", signal: AbortSignal.timeout(3000),
      });
      const manifest = response.ok && await response.json();
      return typeof manifest?.revision === "string" ? manifest.revision : null;
    } catch { return null; }
  }

  async function show() {
    const attempt = ++generation;
    if (!("caches" in window) || (!direct && !await caches.has(store))) return;
    const cache = await caches.open(store);
    const keys = (await cache.keys()).filter((key) => new URL(key.url).searchParams.has("area"));
    if (!keys.length && !direct && !main.classList.contains("saved")) return;
    const sections = [];
    const revision = keys.length ? await currentRevision() : null;
    for (const key of keys) {
      const saved = await cache.match(key);
      const area = await saved?.json().catch(() => null);
      if (!area || typeof area.area !== "string" || !Array.isArray(area.pubs) ||
          !Number.isFinite(Date.parse(area.savedAt)) || !area.revision) continue;
      const section = element("section");
      section.append(element("h2", area.area + " · " + area.city));
      if (attempt !== generation) return;
      if (revision && revision !== area.revision) {
        section.append(element("p", "The pub list has changed. Save this area again on the map."));
        const held = await cache.match(key);
        if (held && (await held.json()).savedAt === area.savedAt) await cache.delete(key);
      } else {
        const when = new Date(area.savedAt).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
        const list = element("ul");
        list.append(...area.pubs.slice(0, 10).map(pubRow).filter(Boolean));
        const remove = element("button", "Remove saved area");
        remove.addEventListener("click", async () => {
          try {
            await cache.delete(key);
            await show();
            main.querySelector("h1").focus();
          } catch { remove.textContent = "Could not remove. Try again"; }
        });
        section.append(element("p", "Saved " + when, "small"), list, remove);
      }
      sections.push(section);
    }
    if (attempt !== generation) return;
    document.title = "Saved pubs · PUBMAXX";
    const heading = element("h1", "Saved pubs");
    heading.tabIndex = -1;
    const back = element("a", "Back to the map");
    back.href = navigator.onLine ? "/map" : "/map?from=offline";
    main.className = "saved";
    main.replaceChildren(element("p", "PUBMAXX", "mark"), heading, element("p", sections.length
      ? "These are saved prices. Walking directions open in Maps and may need a signal."
      : "No saved areas. Choose an area on the map to save its pubs."), back, ...sections);
  }

  const refresh = () => { void show().catch(() => {}); };
  window.addEventListener("pageshow", refresh);
  window.addEventListener("online", refresh);
})();
