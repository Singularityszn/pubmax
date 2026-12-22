(function () {
  if (location.pathname !== "/map") return;

  const priceClass = () => document.querySelector(".mapOpeningPints .price-plaque")?.className ?? "price-plaque";

  // A pub link opens on London for several seconds before the app can show the
  // pub. This card names the pub and its pint until the app opens its sheet.
  async function showLinkedPub(id) {
    if (document.querySelector(".mapDrawer")) return;
    let ended = false;
    // Once the sheet has opened, this pub is never announced again.
    const seen = new MutationObserver(() => { if (document.querySelector(".mapDrawer")) clear(); });
    const limit = setTimeout(clear, 20_000);
    function clear() {
      seen.disconnect();
      clearTimeout(limit);
      ended = true;
      document.querySelector(".mapOpeningPub")?.replaceChildren();
    }
    seen.observe(document.body, { childList: true });

    const response = await fetch(`/api/map-search?${new URLSearchParams({ opening: "1", sel: id })}`, { priority: "high" });
    const pub = response.ok ? (await response.json()).results[0] : null;
    const card = document.querySelector(".mapOpeningPub");
    if (ended || !pub || !card || document.querySelector(".mapDrawer")) return;
    const link = document.createElement("a");
    link.href = pub.href;
    const name = document.createElement("div");
    name.textContent = pub.name;
    const area = document.createElement("span");
    area.textContent = [pub.area, "Loading the map…"].filter(Boolean).join(" · ");
    name.append(area);
    link.append(name);
    if (pub.price) {
      const price = document.createElement("strong");
      price.className = priceClass();
      price.textContent = pub.price;
      link.append(price);
    }
    card.replaceChildren(link);
  }

  if (location.search) {
    const id = new URLSearchParams(location.search).get("sel");
    if (id && /^venue-[a-z0-9]+$/.test(id) && matchMedia("(max-width: 640px)").matches) void showLinkedPub(id).catch(() => {});
    return;
  }

  function start() {
    const root = document.querySelector(".mapOpeningSearch");
    if (!root || root.hasAttribute("data-ready")) return;
    const field = root.querySelector("input");
    const form = root.querySelector("form");
    const results = root.querySelector(".mapOpeningSearchResults");
    const status = root.querySelector(".mapOpeningSearchStatus");
    let timer;
    let active;

    function showMatches(matches, heading) {
      const rows = matches.map((match) => {
        const row = document.createElement("li");
        const link = document.createElement("a");
        link.href = match.href;
        const name = document.createElement("div");
        name.textContent = match.name;
        const location = [match.area, match.qualifier].filter(Boolean).join(" · ");
        if (match.area) {
          const area = document.createElement("span");
          area.textContent = location;
          name.append(area);
        }
        link.append(name);
        if (match.price) {
          const price = document.createElement("strong");
          price.className = priceClass();
          price.textContent = match.price;
          link.append(price);
        }
        if (match.qualifier) link.setAttribute("aria-label", [match.name, location, match.price].filter(Boolean).join(", "));
        row.append(link);
        return row;
      });
      results.replaceChildren(...rows);
      status.textContent = heading ?? (rows.length
        ? `${rows.length} ${rows.length === 1 ? "result" : "results"}.`
        : "No pubs found. Try a pub, an area or a beer.");
    }

    async function search(query) {
      const request = new AbortController();
      active = request;
      try {
        const params = new URLSearchParams({ opening: "1", q: query });
        const response = await fetch(`/api/map-search?${params}`, { priority: "high", signal: request.signal });
        if (!response.ok) throw new Error("Search request failed");
        const { results: matches, heading } = await response.json();
        if (!request.signal.aborted) showMatches(matches, heading);
      } catch {
        if (!request.signal.aborted) status.textContent = "Search is unavailable. Try again.";
      }
    }

    function queryChanged() {
      clearTimeout(timer);
      active?.abort();
      results.replaceChildren();
      const query = field.value.trim();
      status.textContent = query.length < 2 ? "" : "Searching…";
      if (query.length >= 2) timer = setTimeout(() => { void search(query); }, 100);
    }

    field.addEventListener("input", queryChanged);
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const first = results.querySelector("a");
      if (first) first.click();
      else queryChanged();
    });
    root.setAttribute("data-ready", "");
  }

  if (document.querySelector(".mapOpeningSearch")) start();
  else document.addEventListener("DOMContentLoaded", start, { once: true });
})();
