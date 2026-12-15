// Keep this function self-contained. It also runs in the inspector on a connected phone.
export function readMapFrame() {
  const marks = (name) => performance.getEntriesByName("pubmax:" + name, "mark").map((m) => Math.round(m.startTime));
  const starts = marks("map-constructed");
  const first = (name) => marks(name).find((ms) => ms >= starts[0] && ms < (starts[1] ?? Infinity)) ?? null;
  const frame = first("map-first-frame");
  const style = first("map-style-load");
  const card = document.querySelector(".mapFallback[role=alert]");
  const workers = performance.getEntriesByType("resource").filter(({ name }) => {
    const url = new URL(name);
    return url.origin === location.origin && url.pathname.endsWith("/maplibre-gl-worker.mjs");
  });
  return {
    attempts: starts.length,
    constructedMs: starts[0] ?? null,
    styleMs: style,
    frameMs: frame,
    constructedToFrameMs: frame === null ? null : frame - starts[0],
    basemapMs: first("basemap-drawn"),
    pricedPinMs: first("priced-pin-painted"),
    noFrameMs: marks("map-no-frame"),
    fallback: !card ? null : card.textContent.includes("taking too long") ? "slow" :
      card.textContent.includes("couldn't draw") ? "no-frame" : "other",
    retry: Boolean(card?.querySelector("button.mapFallbackRetry")),
    controlled: Boolean(navigator.serviceWorker?.controller),
    workers: workers.map(({ workerStart, transferSize }) => ({
      serviceWorkerStartMs: Math.round(workerStart),
      transferBytes: transferSize,
    })),
  };
}

function assetKind(path) {
  if (path.startsWith("/map-icons/")) return "icons";
  if (path.startsWith("/landing/map-opening/")) return "opening";
  return null;
}

export async function recordMapVisits(page, cdp, url, write) {
  const assets = [];
  // Page CDP events omit the module worker request. Ignore the service worker's background refresh.
  page.context().on("response", (response) => {
    const { origin, pathname } = new URL(response.url());
    if (origin !== url.origin || !pathname.endsWith("/maplibre-gl-worker.mjs") || response.request().serviceWorker()) return;
    assets.push({ kind: "worker", status: response.status(), source: response.fromServiceWorker() ? "service-worker" : "other" });
  });
  cdp.on("Network.responseReceived", ({ response }) => {
    const { origin, pathname } = new URL(response.url);
    const kind = assetKind(pathname);
    if (!kind || origin !== url.origin) return;
    const source = response.fromServiceWorker ? (response.serviceWorkerResponseSource ?? "service-worker")
      : response.fromDiskCache ? "disk" : "other";
    assets.push({ kind, status: response.status, source });
  });
  await page.addInitScript(() => {
    window.__controlledAtStart = Boolean(navigator.serviceWorker?.controller);
  });
  for (const visit of ["cold", "return", "without-http-cache"]) {
    if (visit === "without-http-cache") await cdp.send("Network.clearBrowserCache");
    assets.length = 0;
    const response = await page.goto(url.href, { waitUntil: "domcontentloaded" });
    if (!response?.ok() || new URL(page.url()).pathname !== "/map") throw new Error("Could not open /map");
    const controlledAtStart = await page.evaluate(() => window.__controlledAtStart);
    let frame;
    try {
      await page.waitForFunction(() => document.querySelector(".mapFallback[role=alert]") ||
        performance.getEntriesByName("pubmax:priced-pin-painted", "mark").length > 0);
    } finally {
      frame = await page.evaluate(readMapFrame);
      await write({ visit, controlledAtStart, ...frame, assets: [...assets] });
    }
    if (frame.fallback || frame.noFrameMs.length || frame.frameMs === null || frame.styleMs === null ||
        frame.attempts !== 1 || frame.pricedPinMs === null || controlledAtStart !== (visit !== "cold")) {
      throw new Error(`Check the ${visit} map evidence`);
    }
    if (visit === "cold") await page.waitForFunction(() => Boolean(navigator.serviceWorker?.controller));
  }
}
