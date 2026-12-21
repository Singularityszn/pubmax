import { expect, type Page, type Route } from "@playwright/test";

// A bare `next dev` serves the engine from the version folder. A production
// build serves it from a bundle folder inside that one (lib/maplibreWorkerAssets.ts).
const MAP_ENGINE = /\/vendor\/maplibre\/(?:[^/]+\/)+maplibre-gl\.mjs(?:\?.*)?$/;

/**
 * Hands every map engine request to `handle`. The spec must block service
 * workers, and must await `expectIntercepted` before it reads the page: with no
 * match, the map loads normally and "no map" assertions can pass by accident.
 */
export async function interceptMapEngine(page: Page, handle: (route: Route) => Promise<void>) {
  let requests = 0;
  let handled = 0;
  await page.route(MAP_ENGINE, async (route) => {
    requests += 1;
    await handle(route);
    handled += 1;
  });
  const reached = (count: () => number) =>
    expect.poll(count, { message: "no request matched the map engine address" }).toBeGreaterThan(0);
  return {
    requests: () => requests,
    expectRequested: () => reached(() => requests),
    expectIntercepted: () => reached(() => handled),
  };
}
