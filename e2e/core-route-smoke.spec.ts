import { expect, test, type Page } from "@playwright/test";
import { installAuthDoubles, seedSignedIn, signInForPlanner } from "./helpers/authDoubles";
import { installDeterministicMapBasemap } from "./helpers/mapNetworkFixtures";
import { expectMapLoadingFrameReleased, mobileMapShellControl } from "./helpers/mobileMapShell";
import { coveredControls, expectScreenRules, priceContradictions } from "./helpers/screenRules";
import { expectHydrated, expectStreamedPageSettled } from "./helpers/streamedPage";
import { installVibesFixtures } from "./helpers/vibesFixtures";
import { installPalChatFixture, PAL_ANSWER } from "./helpers/palChatFixture";
import { readCamera } from "./helpers/mapCameraProbe";

// The map paints only with software WebGL on a machine with no GPU.
test.use({
  serviceWorkers: "block",
  launchOptions: { args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] },
});

type CoreRoute = {
  name: string;
  path: string;
  ready: string;
  status?: number;
  allowMapTeardownErrors?: boolean;
  /** The route opens for an account with a handle. */
  signedIn?: boolean;
};

// One cheap contract for the shipped app spine. Feature-specific specs own the
// detailed interactions; this suite answers the more fundamental question:
// can every durable destination render from a clean, keyless production build?
const CORE_ROUTES: CoreRoute[] = [
  { name: "Today", path: "/today", ready: '[data-testid="today-screen"] h1', signedIn: true },
  { name: "Vibes", path: "/tonight", ready: '[data-testid="tonight-screen"] h1', signedIn: true },
  { name: "Explore map", path: "/map", ready: ".mapCanvasWrap", allowMapTeardownErrors: true },
  { name: "Plan", path: "/plan", ready: 'main.planPage h1:has-text("Plan a night")', signedIn: true },
  { name: "Moment", path: "/moment", ready: 'form[aria-label="Private Moment composer"]' },
  { name: "Social", path: "/social", ready: "h1.screenTitle" },
  { name: "You", path: "/u/you", ready: "#you-title" },
  { name: "PubMaxx for Business", path: "/business", ready: ".businessWelcome h1" },
  { name: "Unclaimed profile", path: "/u/testdrinker", ready: 'h1:has-text("Nobody has claimed @testdrinker")', status: 404 },
];

function watchPageErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  return errors;
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.localStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.localStorage.setItem("pubmax_analytics_consent", "denied");
    window.localStorage.setItem("pubmaxx:analytics-consent:v1", "denied");
  });
});

for (const route of CORE_ROUTES) {
  test(`${route.name} route renders its stable scaffold`, async ({ page }) => {
    if (route.signedIn) {
      await installAuthDoubles(page);
      await seedSignedIn(page, "A");
    }
    const errors = watchPageErrors(page);
    if (route.signedIn) await signInForPlanner(page);
    const response = await page.goto(route.path);

    expect(response?.status(), `${route.path} status`).toBe(route.status ?? 200);
    await expect(page.locator(route.ready).first(), `${route.path} ready marker`).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.locator("nextjs-portal")).toHaveCount(0);

    // MapLibre can emit a harmless asynchronous getLayer teardown error on
    // GPU-less Chromium. The map-specific suites distinguish that condition
    // from real render failures; all deterministic routes remain page-error
    // clean here.
    if (!route.allowMapTeardownErrors) expect(errors, `${route.path} page errors`).toEqual([]);
  });
}

test("the screen rules catch a page broken on purpose and clear when it is restored", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/pubs/venue-p7p18j");
  await expectStreamedPageSettled(page);
  const visit = page.getByRole("link", { name: "Open on the map" }).first();
  await expect(visit).toBeVisible();
  expect(await coveredControls(visit)).toEqual([]);
  expect(await priceContradictions(page)).toEqual([]);

  // A bar over the lowest few pixels of the link, and a false empty line.
  await visit.evaluate((link) => {
    const bar = document.createElement("div");
    bar.className = "brokenBar";
    const box = link.getBoundingClientRect();
    bar.style.cssText = `position:absolute;left:0;right:0;height:10px;z-index:9;top:${box.bottom + scrollY - 10}px`;
    const line = document.createElement("p");
    line.className = "brokenLine";
    line.textContent = "No drink prices here yet.";
    document.body.append(bar);
    document.querySelector("main")?.append(line);
  });
  expect(await coveredControls(visit)).toEqual([expect.stringMatching(/Open on the map.*" <- div\.brokenBar/)]);
  expect(await priceContradictions(page)).toEqual([expect.stringMatching(/^"No drink prices here yet\." beside "£/)]);
  // Only the overlay a screen names may cover a control.
  expect(await coveredControls(visit, { openOverlay: ".siteNavBarFloating" })).toHaveLength(1);
  expect(await coveredControls(visit, { openOverlay: ".brokenBar" })).toEqual([]);

  await page.evaluate(() => {
    const row = document.createElement("li");
    row.className = "brokenLine";
    row.textContent = "No prices yet. £5.50";
    document.querySelector("main")?.append(row);
  });
  expect(await priceContradictions(page)).toContain('"No prices yet. £5.50" beside "No prices yet. £5.50"');

  await page.evaluate(() => {
    const tab = document.createElement("button");
    tab.className = "brokenLine";
    tab.setAttribute("role", "tab");
    tab.textContent = "Beer: No prices yet £5.50";
    document.querySelector("main")?.append(tab);
  });
  expect(await priceContradictions(page)).toContain('"Beer: No prices yet £5.50" beside "Beer: No prices yet £5.50"');

  await page.evaluate(() => document.querySelectorAll(".brokenBar, .brokenLine").forEach((node) => node.remove()));
  await expectScreenRules(page);
});

test("screen rules keep the visible position and detect a clipped centre", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 667 });
  await page.setContent(`
    <style>body { margin: 0; height: 1500px } button { height: 44px }
      #covered { position: absolute; top: 620px }
      footer { position: fixed; bottom: 0; height: 50px; width: 100%; background: white }
      #clip { position: absolute; top: 100px; height: 17px; overflow: hidden }
      #list { position: absolute; top: 200px; height: 17px; overflow: auto }
      #viewport-edge { position: fixed; top: 655px; left: 250px }
    </style>
    <div id="clip"><button>Clipped</button></div>
    <div id="list"><button>List row</button></div>
    <button id="covered">Covered</button><footer></footer><button id="viewport-edge">Viewport edge</button>
  `);
  expect(await coveredControls(page.locator("#covered"))).toEqual([expect.stringContaining("footer")]);
  expect(await coveredControls(page.getByRole("button", { name: "Clipped" }))).not.toEqual([]);
  expect(await coveredControls(page.getByRole("button", { name: "List row" }))).toEqual([]);
  expect(await coveredControls(page.getByRole("button", { name: "Viewport edge" }), { atRest: true })).not.toEqual([]);
  expect(await coveredControls(page.getByRole("button", { name: "List row" }), { atRest: true })).toEqual([]);
  await page.setContent(`
    <style>body { margin: 0; height: 1000px } button { height: 44px }
      .mobileTabBar { position: fixed; bottom: 0; height: 70px; width: 100%; background: white }
      #under { position: relative; margin-top: 620px }
    </style><button id="under">Scrollable</button><nav class="mobileTabBar"></nav>
  `);
  expect(await coveredControls(page.locator("#under"))).toEqual([]);
  await page.evaluate(() => {
    document.querySelector<HTMLElement>("#under")!.style.marginTop = "896px";
    window.scrollTo(0, document.body.scrollHeight);
  });
  expect(await coveredControls(page.locator("#under"))).not.toEqual([]);
  await page.evaluate(() => {
    const button = document.querySelector<HTMLElement>("#under")!;
    button.style.cssText = "position: relative; margin-top: 955px";
    window.scrollTo(0, document.body.scrollHeight);
  });
  expect(await coveredControls(page.locator("#under"))).not.toEqual([]);
  await page.setContent(`
    <style>body { margin: 0 } button { display: block; height: 44px }
      .planCreateOverlay { position: fixed; inset: 0; overflow-y: auto }
      .planCreateSheet__save { position: sticky; bottom: 0; height: 90px; background: white }
      #field { margin-top: 600px } #rest { height: 400px }
    </style><div class="planCreateOverlay"><button id="field">Field</button><div id="rest"></div><div class="planCreateSheet__save"></div></div>
  `);
  expect(await coveredControls(page.locator("#field"))).toEqual([]);
  // The sheet has no more to scroll, so the bar covers the field for good.
  await page.evaluate(() => {
    document.querySelector("#rest")!.remove();
    document.querySelector<HTMLElement>(".planCreateSheet__save")!.style.marginTop = "-60px";
  });
  expect(await coveredControls(page.locator("#field"))).toEqual([expect.stringContaining("planCreateSheet__save")]);
});

type RuledScreen = {
  name: string;
  path: string;
  ready: (page: Page) => Promise<void>;
  signedIn?: boolean;
  fixtures?: (page: Page) => Promise<void>;
  /** The overlay this screen opens on purpose. It may cover what is behind it. */
  openOverlay?: string;
};

async function installMapFixtures(page: Page, tubeLines: string[] = []): Promise<void> {
  await installDeterministicMapBasemap(page);
  await page.route("**/api/citymcp/status**", (route) => route.fulfill({ json: {
    asOf: null,
    weather: null,
    signals: [],
    tubeLines: tubeLines.map((line) => ({ line, status: "Severe Delays" })),
  } }));
}

/** The status strip takes the berth the city suggestion leaves. */
async function installTubeDelays(page: Page): Promise<void> {
  await installMapFixtures(page, ["Bakerloo", "Central", "Jubilee"]);
  await page.addInitScript(() => {
    sessionStorage.setItem("pubmax:citySuggestDismiss:v1", "1");
    localStorage.setItem("pubmax:map-first-visit-arrival:v1", "dismissed");
  });
}

const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) <= 640;

async function tubeDelaysReady(page: Page): Promise<void> {
  await expectMapLoadingFrameReleased(page);
  if (!isPhone(page)) await expect(page.locator(".cityStatusBanner")).toBeVisible({ timeout: 45_000 });
}

async function searchReady(page: Page): Promise<void> {
  await expectMapLoadingFrameReleased(page);
  if (isPhone(page)) await (await mobileMapShellControl(page, "search")).click();
  await page.getByRole("combobox", { name: "Search pubs" }).fill("red lion");
  await expect(page.getByRole("listbox", { name: "Search suggestions" }).getByRole("option").first()).toBeVisible();
}

const readyOn = (selector: string) => (page: Page) =>
  expect(page.locator(selector).first()).toBeVisible({ timeout: 20_000 });

/** A pub's price arrives after its page: the estimate waits for the logbook to say nobody has logged one. */
const pubPriceReady = (page: Page) =>
  expect(page.getByRole("region", { name: "Price record" })).toContainText("£", { timeout: 20_000 });

async function venueSheetReady(page: Page): Promise<void> {
  await expectMapLoadingFrameReleased(page);
  const sheet = page.locator(".mapDrawer.right.open");
  await expect(sheet).toBeVisible();
  await expect(sheet.locator("[data-venue-hero-price]")).toContainText("£");
}

async function largeTextHomeReady(page: Page): Promise<void> {
  await page.addStyleTag({ content: "html { font-size: 150% !important; }" });
  await expect(page.locator(".analyticsConsentPrompt")).toHaveCount(0);
}

async function answeredPalReady(page: Page): Promise<void> {
  await emptyPalReady(page);
  await page.getByRole("textbox", { name: /Where, how many, what budget/i }).fill("cheapest pint in Soho");
  await page.getByRole("button", { name: "Ask" }).click();
  await expect(page.locator(".palChatRow--pal .palChatBubble").filter({ hasText: PAL_ANSWER })).toBeVisible();
}

async function emptyPalReady(page: Page): Promise<void> {
  const input = page.getByRole("textbox", { name: /Where, how many, what budget/i });
  await expect(input).toBeVisible();
  await expectHydrated(input);
  await expectHydrated(page.getByRole("button", { name: "Ask" }));
}

const RULED_SCREENS: RuledScreen[] = [
  { name: "Home with large text", path: "/?home=1", ready: largeTextHomeReady },
  { name: "Map", path: "/map", ready: expectMapLoadingFrameReleased, fixtures: (page) => installMapFixtures(page) },
  { name: "Map with tube delays and a price limit", path: "/map?max=5.00", ready: tubeDelaysReady, fixtures: installTubeDelays },
  { name: "Search", path: "/map", ready: searchReady, fixtures: (page) => installMapFixtures(page), openOverlay: ".mapSearchSuggestPanel" },
  { name: "Venue sheet with prices", path: "/map?sel=venue-p7p18j", ready: venueSheetReady, fixtures: (page) => installMapFixtures(page), openOverlay: ".mapDrawer.right.open" },
  { name: "Pub with prices", path: "/pubs/venue-p7p18j", ready: pubPriceReady },
  { name: "Pub without prices", path: "/pubs/venue-60y3sa", ready: pubPriceReady },
  { name: "Pub Pal empty", path: "/pal/chat", ready: emptyPalReady, signedIn: true, fixtures: installPalChatFixture },
  { name: "Pub Pal answered", path: "/pal/chat", ready: answeredPalReady, signedIn: true, fixtures: installPalChatFixture },
  { name: "Social", path: "/social", ready: readyOn("h1.screenTitle"), signedIn: true },
  { name: "Tonight", path: "/tonight", ready: readyOn('[data-testid="tonight-screen"] h1'), signedIn: true, fixtures: installVibesFixtures },
  { name: "Plan", path: "/plan", ready: readyOn("main.planPage h1"), signedIn: true, openOverlay: ".planCreateOverlay" },
];

for (const viewport of [
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
  { width: 1440, height: 900 },
]) {
  for (const screen of RULED_SCREENS) {
    test(`${screen.name} keeps the screen rules at ${viewport.width}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await page.emulateMedia({ reducedMotion: "reduce" });
      if (screen.signedIn) {
        await installAuthDoubles(page);
        await seedSignedIn(page, "A");
      }
      await screen.fixtures?.(page);
      if (screen.signedIn) await signInForPlanner(page);
      await page.goto(screen.path);
      await screen.ready(page);
      await expect(page.locator(".analyticsConsentPrompt")).toHaveCount(0);
      await expectScreenRules(page, { openOverlay: screen.openOverlay });
    });
  }
}

for (const width of [1024, 1280, 1440, 1920]) {
  for (const query of ["max=5.00", "drink=coffee&drinkMax=5.00"]) {
    for (const planner of [false, true]) test(`${width}px zoom remains clickable beside tube delays with ${query}, planner ${planner}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ reducedMotion: "reduce" });
      await installTubeDelays(page);
      // The rail holds only area news. A stale feed or an area with no news renders
      // it empty, so the read we could not run keeps it on screen every day.
      await page.route("**/api/area-news?**", (route) => route.fulfill({ status: 503, json: { status: "unavailable" } }));
      await page.addInitScript(() => {
        localStorage.setItem("pubmax:map-first-visit-arrival:v1", "dismissed");
        localStorage.setItem("pubmaxx:analytics-consent:v1", "denied");
      });
      await page.goto(`/map?${query}`);
      await expect(page.locator(".cityStatusBanner")).toBeVisible({ timeout: 45_000 });
      await expect(page.locator(".mapRail")).toBeVisible();
      const zoomIn = page.getByRole("button", { name: "Zoom in", exact: true });
      const zoomOut = page.getByRole("button", { name: "Zoom out", exact: true });
      if (planner) {
        await page.locator(".mapToolbar").getByRole("button", { name: "Plan a night" }).click();
        await expect(page.locator(".appShell")).toHaveClass(/planning-open/);
        await expect(page.locator(".cityStatusBanner")).toBeVisible();
      }
      const header = (await page.locator(".siteNavBarFloating").boundingBox())!;
      const zoomBox = (await zoomIn.boundingBox())!;
      expect(zoomBox.y).toBeGreaterThanOrEqual(header.y + header.height);
      const before = await readCamera(page);
      await zoomIn.click();
      await expect.poll(async () => { const camera = await readCamera(page); return !camera.moving && camera.zoom > before.zoom; }).toBe(true);
      const raised = await readCamera(page);
      await zoomOut.click();
      await expect.poll(async () => (await readCamera(page)).zoom).toBeLessThan(raised.zoom);
    });
  }
}

test("a picked walk keeps zoom clear of tube delays", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await installTubeDelays(page);
  await page.addInitScript(() => localStorage.setItem("pubmaxx:analytics-consent:v1", "denied"));
  await page.goto("/map?mode=build&pubs=venue-7tarkc,venue-122cuu1,venue-s2ppfm");
  await expect(page.locator(".mapCanvasWrap")).toHaveAttribute("data-route-stops", "3", { timeout: 60_000 });
  await expect(page.locator(".cityStatusBanner")).toBeVisible({ timeout: 45_000 });
  const zoomIn = page.getByRole("button", { name: "Zoom in", exact: true });
  const zoomOut = page.getByRole("button", { name: "Zoom out", exact: true });
  const before = await readCamera(page);
  await zoomIn.click();
  await expect.poll(async () => { const camera = await readCamera(page); return !camera.moving && camera.zoom > before.zoom; }).toBe(true);
  const raised = await readCamera(page);
  await zoomOut.click();
  await expect.poll(async () => (await readCamera(page)).zoom).toBeLessThan(raised.zoom);
});
