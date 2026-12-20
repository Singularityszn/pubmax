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
    // The opening map can paint a real price before the full map adopts it.
    pricedPinMs: marks("priced-pin-painted").find((ms) => ms < (starts[1] ?? Infinity)) ?? null,
    toolbarMs: marks("phone-toolbar-ready")[0] ?? null,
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

function mapVisitReady() {
  const count = (name) => performance.getEntriesByName("pubmax:" + name, "mark").length;
  if (document.querySelector(".mapFallback[role=alert]") || count("map-no-frame") || count("map-constructed") > 1) return true;
  const search = document.querySelector(".mapTopSearchTrigger");
  if (!count("phone-toolbar-ready") && search && !search.disabled && search.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) &&
      !document.documentElement.dataset.mapBoot && !document.querySelector(".mapLoading") &&
      Object.keys(search).some((key) => key.startsWith("__reactProps$"))) {
    const box = search.getBoundingClientRect();
    if (search.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))) {
      performance.mark("pubmax:phone-toolbar-ready");
    }
  }
  return ["priced-pin-painted", "map-constructed", "map-style-load", "map-first-frame", "phone-toolbar-ready"].every(count);
}

// Do this only after measuring the visits. A tap can warm the detail panel.
export async function tapPricedPin(page) {
  const selected = await page.waitForFunction(() => {
    const probe = window.__pubmaxPaintedMapTapPoints;
    const stable = probe?.() ?? [];
    if (!stable.length) return false;
    const points = probe.priced().filter((point) => point.kind === "pin" &&
      stable.some((pin) => pin.kind === "pin" && pin.id === point.id) &&
      point.x > 16 && point.x < innerWidth - 16 && point.y > 16 && point.y < innerHeight - 16);
    return points.find((point) => point.freshPrice) ?? points[0];
  });
  const target = await selected.jsonValue();
  await selected.dispose();
  await page.evaluate(() => window.addEventListener("pointerdown", () => {
    performance.mark("pubmax:probe-pin-tap");
  }, { capture: true, once: true }));
  const [shown] = await Promise.all([
    page.waitForFunction(() => {
      const tap = performance.getEntriesByName("pubmax:probe-pin-tap", "mark")[0];
      const price = document.querySelector(".explorePinCard .explorePinPrice");
      if (!tap || !price?.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
      return new Promise((resolve) => requestAnimationFrame(() => resolve({
        name: document.querySelector(".explorePinCard strong")?.innerText,
        price: price.innerText,
        tapToCardMs: Math.round(performance.now() - tap.startTime),
      })));
    }),
    page.touchscreen.tap(target.x, target.y),
  ]);
  const answer = await shown.jsonValue();
  await shown.dispose();
  if (!answer.name || Number(answer.price.replace(/^£/, "")) !== target.priceGbp) {
    throw new Error(`Tapped ${target.id} (£${target.priceGbp}), got ${JSON.stringify(answer)}`);
  }
  // The preview does not own the URL. Opening its sheet commits the selection.
  await page.locator(".explorePinOpen").tap();
  const sheet = page.locator('.mobileSheetPortal[data-sheet-kind="venue"]');
  await sheet.getByText(answer.price, { exact: true }).first().waitFor({ state: "visible" });
  const venue = new URL(page.url()).searchParams.get("sel");
  if (venue !== target.id) throw new Error(`Tapped ${target.id} but opened ${venue}`);
  return { venue, ...answer };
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
      await page.waitForFunction(mapVisitReady);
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
