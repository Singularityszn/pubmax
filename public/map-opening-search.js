(function () {
  if (location.pathname !== "/map" || location.search) return;

  function start() {
    const root = document.querySelector(".mapOpeningSearch");
    if (!root || root.hasAttribute("data-ready")) return;
    const field = root.querySelector("input");
    const form = root.querySelector("form");
    const results = root.querySelector(".mapOpeningSearchResults");
    const status = root.querySelector(".mapOpeningSearchStatus");
    let timer;
    let active;

    function showMatches(matches) {
      const rows = matches.map((match) => {
        const row = document.createElement("li");
        const link = document.createElement("a");
        link.href = match.href;
        link.textContent = match.name;
        const location = [match.area, match.qualifier].filter(Boolean).join(" · ");
        if (match.area) {
          const area = document.createElement("span");
          area.textContent = location;
          link.append(area);
        }
        if (match.qualifier) link.setAttribute("aria-label", `${match.name}, ${location}`);
        row.append(link);
        return row;
      });
      results.replaceChildren(...rows);
      status.textContent = rows.length
        ? `${rows.length} ${rows.length === 1 ? "pub" : "pubs"} found.`
        : "No London pubs found.";
    }

    async function search(query) {
      const request = new AbortController();
      active = request;
      try {
        const params = new URLSearchParams({ opening: "1", q: query });
        const response = await fetch(`/api/map-search?${params}`, { priority: "high", signal: request.signal });
        if (!response.ok) throw new Error("Search request failed");
        const { results: matches } = await response.json();
        if (!request.signal.aborted) showMatches(matches);
      } catch {
        if (!request.signal.aborted) status.textContent = "Search is unavailable. Try again.";
      }
    }

    function queryChanged() {
      clearTimeout(timer);
      active?.abort();
      results.replaceChildren();
      const query = field.value.trim();
      status.textContent = query.length < 2 ? "" : "Searching London pubs…";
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
