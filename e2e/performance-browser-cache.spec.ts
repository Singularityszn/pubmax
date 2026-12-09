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

test("cold account samples clear cache and unrelated state while retaining the signed-in session", async ({ page }) => {
  const { coolBrowser } = await import("./helpers/webVitals");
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
    await page.goto(origin);
    await page.evaluate(() => {
      localStorage.setItem("sb-127-auth-token", "session");
      localStorage.setItem("pubmax:resume-persisted:v2", "marker");
      localStorage.setItem("other", "residue");
    });
    await page.context().addCookies(["pubmax_session_resume", "pubmax_session_read", "other"].map((name) => ({ name, value: "test", url: origin })));
    await coolBrowser(page, true);
    expect(await page.evaluate(() => ({ session: localStorage.getItem("sb-127-auth-token"), marker: localStorage.getItem("pubmax:resume-persisted:v2"), other: localStorage.getItem("other") }))).toEqual({ session: "session", marker: "marker", other: null });
    expect((await page.context().cookies()).map((cookie) => cookie.name).sort()).toEqual(["pubmax_session_read", "pubmax_session_resume"]);
    await page.reload();
    expect(assetRequests).toBe(2);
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

test("the Plan measurement uses the first tap on the pub search", async ({ page }) => {
  const { exercisePrimaryAction } = await import("./helpers/webVitals");
  const server = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html" });
    response.end(`<main><section class="planOwnCrawl__entry"><div class="planOwnCrawl__searchField">
      <input type="search" onclick="document.getElementById('result').textContent='opened'">
      </div></section><output id="result"></output></main>`);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Local Plan server did not start");
  try {
    await page.goto(`http://127.0.0.1:${address.port}/plan`);
    expect(await exercisePrimaryAction(page, "/plan")).toBe(true);
    await expect(page.locator("#result")).toHaveText("opened");
  } finally {
    server.close();
    await once(server, "close");
  }
});

test("the Plan editable timing waits for the pub search to take input", async ({ browser }) => {
  const { timePlanEditable } = await import("./helpers/webVitals");
  const server = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html" });
    response.end(`<main><label>Find a pub<input id="pub" type="search" disabled></label>
      <script>setTimeout(() => { document.getElementById("pub").disabled = false; }, 50)</script></main>`);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Local Plan timing server did not start");
  const context = await browser.newContext({ baseURL: `http://127.0.0.1:${address.port}` });
  try {
    const page = await context.newPage();
    expect(await timePlanEditable(page)).toBeGreaterThanOrEqual(0);
    await expect(page.getByRole("searchbox", { name: "Find a pub" })).toBeEditable();
  } finally {
    await context.close();
    server.close();
    await once(server, "close");
  }
});
