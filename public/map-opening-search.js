(function () {
  const priceClass = () => document.querySelector(".mapOpeningPints .price-plaque")?.className ?? "price-plaque";

  // A pub link opens on London for several seconds before the app can show the
  // pub. This card names the pub and its pint until the app opens its sheet.
  async function showLinkedPub(id) {
    const request = fetch(`/api/map-search?${new URLSearchParams({ opening: "1", sel: id })}`, { priority: "high" });
    request.catch(() => {});
    // This file can run before the page has a body to watch or a card to fill.
    if (document.readyState === "loading") {
      await new Promise((resolve) => document.addEventListener("DOMContentLoaded", resolve, { once: true }));
    }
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

    const response = await request;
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

  const linked = location.pathname === "/map" && new URLSearchParams(location.search).get("sel");
  if (linked && /^venue-[a-z0-9]+$/.test(linked) && matchMedia("(max-width: 640px)").matches) void showLinkedPub(linked).catch(() => {});

  // The search box is in the first paint, before this file arrives. The
  // listeners sit on the document, so they also serve a box that mounts later.
  const part = (selector) => document.querySelector(`.mapOpeningSearch ${selector}`);
  let timer;
  let active;
  let submitAfterSearch = false;
  let searched = "";

  function say(message) {
    const status = part(".mapOpeningSearchStatus");
    if (status) status.textContent = message;
  }

  function showMatches(matches, heading, defaultIndex = 0) {
    const rows = matches.map((match, index) => {
      const row = document.createElement("li");
      const link = document.createElement("a");
      link.href = match.href;
      if (index === defaultIndex) link.dataset.enter = "";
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
    part(".mapOpeningSearchResults")?.replaceChildren(...rows);
    say(heading ?? (rows.length
      ? `${rows.length} ${rows.length === 1 ? "result" : "results"}.`
      : "Nothing matching that. Try a pub, an area or a drink."));
  }

  async function search(query) {
    const request = new AbortController();
    active = request;
    try {
      const params = new URLSearchParams({ opening: "1", q: query });
      const response = await fetch(`/api/map-search?${params}`, { priority: "high", signal: request.signal });
      if (!response.ok) throw new Error("Search request failed");
      const { results: matches, heading, defaultIndex } = await response.json();
      if (request.signal.aborted) return;
      showMatches(matches, heading, defaultIndex);
      if (submitAfterSearch && document.activeElement === part("input")) part("a[data-enter]")?.click();
      submitAfterSearch = false;
    } catch {
      if (!request.signal.aborted) say("Search is unavailable. Try again.");
    }
  }

  function queryChanged() {
    submitAfterSearch = false;
    clearTimeout(timer);
    active?.abort();
    part(".mapOpeningSearchResults")?.replaceChildren();
    const query = part("input")?.value.trim() ?? "";
    searched = query;
    say(query.length < 2 ? "" : "Searching…");
    if (query.length >= 2) timer = setTimeout(() => { void search(query); }, 100);
  }

  document.addEventListener("input", (event) => {
    if (event.target === part("input")) queryChanged();
  });
  document.addEventListener("submit", (event) => {
    if (event.target !== part("form")) return;
    event.preventDefault();
    if (part("input")?.value.trim() !== searched) queryChanged();
    const target = part("a[data-enter]");
    if (target) target.click();
    else if (!part(".mapOpeningSearchResults a")) {
      queryChanged();
      submitAfterSearch = true;
    }
  });
  // `required` stops an empty Enter from reloading the map before this file is here.
  document.addEventListener("invalid", (event) => {
    if (event.target === part("input")) event.preventDefault();
  }, true);
  // Text typed before this file arrived has not been searched yet.
  if (part("input")?.value) queryChanged();
})();
