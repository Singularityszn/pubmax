import { expect, test, type Page } from "@playwright/test";
import { installAuthDoubles, seedSignedIn, signInForPlanner } from "./helpers/authDoubles";
import { installDeterministicMapBasemap } from "./helpers/mapNetworkFixtures";
import { expectMapLoadingFrameReleased, mobileMapShellControl } from "./helpers/mobileMapShell";
import { coveredControls, expectScreenRules, priceContradictions } from "./helpers/screenRules";
import { expectStreamedPageSettled } from "./helpers/streamedPage";
import { installVibesFixtures } from "./helpers/vibesFixtures";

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
  { name: "Plan", path: "/plan", ready: 'main.planPage h1:has-text("Plan a pub crawl")', signedIn: true },
  { name: "Moment", path: "/moment", ready: 'form[aria-label="Private Moment composer"]' },
  { name: "Social", path: "/social", ready: "h1.screenTitle" },
  { name: "You", path: "/u/you", ready: "#you-title" },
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
  expect(await coveredControls(visit)).toEqual([expect.stringMatching(/Open on the map" <- div\.brokenBar/)]);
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
    const line = document.createElement("p");
    line.className = "brokenLine";
    line.textContent = "We don't list prices where you are yet";
    document.querySelector("main")?.append(line);
  });
  expect(await priceContradictions(page)).toContainEqual(expect.stringMatching(/^"We don't list prices where you are yet" beside "£/));

  await page.evaluate(() => document.querySelectorAll(".brokenBar, .brokenLine").forEach((node) => node.remove()));
  await expectScreenRules(page);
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
  await page.addInitScript(() => sessionStorage.setItem("pubmax:citySuggestDismiss:v1", "1"));
}

const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) <= 640;

async function tubeDelaysReady(page: Page): Promise<void> {
  await expectMapLoadingFrameReleased(page);
  if (!isPhone(page)) await expect(page.locator(".cityStatusBanner")).toBeVisible();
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

/** The analytics choice docks on the phone tab bar, whose height large text changes. */
async function installLargeTextConsent(page: Page): Promise<void> {
  await page.addInitScript(() => {
    localStorage.removeItem("pubmaxx:analytics-consent:v1");
    sessionStorage.setItem("pubmax:consent-answer-moment:v1", "venue-sheet");
  });
}

async function largeTextConsentReady(page: Page): Promise<void> {
  await page.addStyleTag({ content: "html { font-size: 150% !important; }" });
  await expect(page.locator(".analyticsConsentPrompt")).toBeVisible();
}

const RULED_SCREENS: RuledScreen[] = [
  { name: "Home with large text and the analytics choice", path: "/?home=1", ready: largeTextConsentReady, fixtures: installLargeTextConsent },
  { name: "Map", path: "/map", ready: expectMapLoadingFrameReleased, fixtures: (page) => installMapFixtures(page) },
  { name: "Map with tube delays", path: "/map", ready: tubeDelaysReady, fixtures: installTubeDelays },
  { name: "Search", path: "/map", ready: searchReady, fixtures: (page) => installMapFixtures(page), openOverlay: ".mapSearchSuggestPanel" },
  { name: "Venue sheet with prices", path: "/map?sel=venue-p7p18j", ready: venueSheetReady, fixtures: (page) => installMapFixtures(page), openOverlay: ".mapDrawer.right.open" },
  { name: "Pub with prices", path: "/pubs/venue-p7p18j", ready: pubPriceReady },
  { name: "Pub without prices", path: "/pubs/venue-60y3sa", ready: pubPriceReady },
  { name: "Pub Pal", path: "/pal", ready: readyOn("h1") },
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
      await expectStreamedPageSettled(page);
      await screen.ready(page);
      await expectScreenRules(page, { openOverlay: screen.openOverlay });
    });
  }
}
