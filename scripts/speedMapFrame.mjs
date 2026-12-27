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

// A resting map's priced pin, or the priced cluster to open on the way to one.
function pricedTapTarget(openedAtZoom) {
  const camera = window.__pubmaxMapCamera?.read();
  const probe = window.__pubmaxPaintedMapTapPoints;
  const stable = probe?.() ?? [];
  if (!camera || camera.moving || camera.settling || camera.zoom <= openedAtZoom || !stable.length) return false;
  const priced = probe.priced().filter(({ x, y }) => x > 16 && x < innerWidth - 16 && y > 16 && y < innerHeight - 16);
  const pins = priced.filter((point) => point.kind === "pin" && stable.some((pin) => pin.kind === "pin" && pin.id === point.id));
  const pin = pins.find((point) => point.freshPrice) ?? pins[0];
  if (pin) return { pin };
  const fromCentre = ({ x, y }) => Math.hypot(x - innerWidth / 2, y - innerHeight / 2);
  const cluster = priced.filter((point) => point.kind === "cluster").sort((a, b) => fromCentre(a) - fromCentre(b))[0];
  return cluster ? { cluster, zoom: camera.zoom } : false;
}

// The mark carries what took the tap, and whether MapLibre listens there.
function markNextTap(page, name) {
  return page.evaluate((mark) => {
    window.__pubmaxPaintedMapTapPoints.trace.start();
    window.addEventListener("pointerdown", ({ target }) => {
      const taker = target instanceof Element ? target : document.documentElement;
      performance.mark(mark, { detail: {
        taker: `${taker.nodeName}.${taker.getAttribute("class")}`,
        onMap: Boolean(taker.closest(".maplibregl-canvas-container")),
      } });
    }, { capture: true, once: true });
  }, name);
}

async function nextPricedTapTarget(page, openedAtZoom, cluster) {
  try {
    const found = await page.waitForFunction(pricedTapTarget, openedAtZoom);
    const target = await found.jsonValue();
    await found.dispose();
    return target;
  } catch (error) {
    if (error.name !== "TimeoutError") throw error;
    const seen = await page.evaluate(() => ({
      camera: window.__pubmaxMapCamera?.read() ?? null,
      priced: (window.__pubmaxPaintedMapTapPoints?.priced() ?? []).map(({ kind, x, y }) => ({ kind, x: Math.round(x), y: Math.round(y) })),
    }));
    if (cluster && !(seen.camera?.zoom > openedAtZoom)) {
      throw new Error(`The map took the tap for cluster ${cluster.id}, but the zoom did not rise above ${openedAtZoom}: ${JSON.stringify(seen)}`, { cause: error });
    }
    throw new Error(`A price painted, but no priced pin or cluster can take a tap: ${JSON.stringify(seen)}`, { cause: error });
  }
}

// Do this only after measuring the visits. A tap can warm the detail panel.
export async function tapPricedPin(page) {
  if (!await page.evaluate(() => performance.getEntriesByName("pubmax:priced-pin-painted", "mark").length)) {
    throw new Error("No price painted on the map, so there is no priced pin to tap");
  }
  // The map opens with the pubs gathered. A person opens a cluster to reach one pub's price.
  let target = await nextPricedTapTarget(page, -1);
  for (let opened = 0; !target.pin; opened += 1) {
    if (opened === 4) throw new Error(`No single priced pin after opening ${opened} priced clusters`);
    const { cluster, zoom } = target;
    await markNextTap(page, "pubmax:probe-cluster-tap");
    await page.touchscreen.tap(cluster.x, cluster.y);
    const tap = await page.evaluate(() => performance.getEntriesByName("pubmax:probe-cluster-tap", "mark").at(-1)?.detail);
    if (!tap?.onMap) throw new Error(`The tap for cluster ${cluster.id} landed on ${tap?.taker}`);
    target = await nextPricedTapTarget(page, zoom, cluster);
  }
  target = target.pin;
  await markNextTap(page, "pubmax:probe-pin-tap");
  const [shown] = await Promise.all([
    page.waitForFunction(() => {
      const tap = performance.getEntriesByName("pubmax:probe-pin-tap", "mark")[0];
      if (tap && !tap.detail.onMap) return { taker: tap.detail.taker };
      const price = document.querySelector(".explorePinCard .explorePinPrice");
      if (!tap || !price?.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
      return new Promise((resolve) => requestAnimationFrame(() => resolve({
        name: document.querySelector(".explorePinCard strong")?.innerText,
        price: price.innerText,
        tapToCardMs: Math.round(performance.now() - tap.startTime),
      })));
    }),
    page.touchscreen.tap(target.x, target.y),
  ]).catch(async (error) => {
    if (error.name !== "TimeoutError") throw error;
    const seen = await page.evaluate((id) => {
      const click = window.__pubmaxPaintedMapTapPoints?.trace.read().clicks.at(-1);
      return {
        taker: performance.getEntriesByName("pubmax:probe-pin-tap", "mark")[0]?.detail.taker ?? null,
        camera: window.__pubmaxMapCamera?.read() ?? null,
        pin: (window.__pubmaxPaintedMapTapPoints?.priced() ?? []).filter((point) => point.id === id).map(({ x, y }) => ({ x: Math.round(x), y: Math.round(y) })),
        // What the map's own click router resolved for this tap. Null: no click reached it.
        click: click ? { point: click.point, winnerId: click.winnerId, hits: click.hits.slice(0, 4), zoom: click.camera?.zoom ?? null } : null,
      };
    }, target.id);
    throw new Error(`The map took the tap for ${target.id} at ${Math.round(target.x)}, ${Math.round(target.y)}, but no pin card opened: ${JSON.stringify(seen)}`, { cause: error });
  });
  const answer = await shown.jsonValue();
  await shown.dispose();
  if (answer.taker) throw new Error(`The tap for ${target.id} landed on ${answer.taker}`);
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
