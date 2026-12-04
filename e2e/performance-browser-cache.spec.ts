import { createServer } from "node:http";
import { once } from "node:events";
import { expect, test } from "@playwright/test";

import { preparePerfPage } from "./helpers/perfMeasurement";
import { PERFORMANCE_BUDGETS } from "../lib/performanceBudgets";

test("the performance page keeps the browser cache when the route list includes account pages", async ({ page }) => {
  let assetRequests = 0;
  const server = createServer((request, response) => {
    if (request.url === "/asset.js") {
      assetRequests += 1;
      response.writeHead(200, { "content-type": "application/javascript", "cache-control": "public, max-age=3600" });
      response.end("window.cacheProof = true;");
      return;
    }
    response.writeHead(200, { "content-type": "text/html", "cache-control": "no-store" });
    response.end('<main>Ready</main><script src="/asset.js"></script>');
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Local cache server did not start");
  const origin = `http://127.0.0.1:${address.port}`;
  try {
    await preparePerfPage(page, origin, { ...PERFORMANCE_BUDGETS.method, thirdPartyBlocked: false, cpuThrottleRate: 1, network: { ...PERFORMANCE_BUDGETS.method.network, profile: "loopback" } }, [
      { path: "/", readySelector: "main" },
      { path: "/today", readySelector: "main", account: "claimed" },
    ]);
    await page.goto(origin);
    await page.reload();
    expect(assetRequests).toBe(1);
  } finally {
    server.close();
    await once(server, "close");
  }
});

test("the home measurement uses the map control after a redirect", async ({ page }) => {
  const { exercisePrimaryAction, closeMapControlsAfterMeasurement } = await import("./helpers/webVitals");
  const server = createServer((request, response) => {
    if (request.url === "/") {
      response.writeHead(302, { location: "/map" });
      response.end();
      return;
    }
    response.writeHead(200, { "content-type": "text/html" });
    response.end(`<main><button class="mapLayersFab" onclick="document.querySelector('dialog').showModal()">Layers</button>
      <dialog aria-label="Map controls"><button onclick="this.parentElement.close()">Close Map controls</button></dialog></main>`);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Local redirect server did not start");
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`http://127.0.0.1:${address.port}/`);
    expect(await exercisePrimaryAction(page, "/")).toBe(true);
    const dialog = page.getByRole("dialog", { name: "Map controls" });
    await expect(dialog).toBeVisible();
    await closeMapControlsAfterMeasurement(page);
    await expect(dialog).toBeHidden();
  } finally {
    server.close();
    await once(server, "close");
  }
});
