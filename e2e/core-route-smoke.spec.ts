import { expect, test, type Page } from "@playwright/test";
import { signInForPlanner } from "./helpers/authDoubles";
import { installDeterministicMapBasemap } from "./helpers/mapNetworkFixtures";
import { expectMapLoadingFrameReleased, mobileMapShellControl } from "./helpers/mobileMapShell";
import { expectScreenRules } from "./helpers/screenRules";
import { expectHydrated } from "./helpers/streamedPage";
import { installVibesFixtures } from "./helpers/vibesFixtures";
import { installPalChatFixture, PAL_ANSWER } from "./helpers/palChatFixture";
import { watchPageErrors } from "./helpers/pageErrors";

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
  { name: "Moment", path: "/moment", ready: 'form[aria-label="Private Moment composer"]' },
  { name: "Social", path: "/social", ready: "h1.screenTitle" },
  { name: "You", path: "/u/you", ready: "#you-title" },
  { name: "PubMaxx for Business", path: "/business", ready: ".businessWelcome h1" },
  { name: "Unclaimed profile", path: "/u/testdrinker", ready: 'h1:has-text("Nobody has claimed @testdrinker")', status: 404 },
];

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
    const errors = watchPageErrors(page);
    if (route.signedIn) await signInForPlanner(page);
    const response = await page.goto(route.path);

    expect(response?.status(), `${route.path} status`).toBe(route.status ?? 200);
    await expect(page.locator(route.ready).first(), `${route.path} ready marker`).toBeVisible({
      timeout: 20_000,
    });

    // MapLibre can emit a harmless asynchronous getLayer teardown error on
    // GPU-less Chromium. The map-specific suites distinguish that condition
    // from real render failures; all deterministic routes remain page-error
    // clean here.
    if (!route.allowMapTeardownErrors) expect(errors, `${route.path} page errors`).toEqual([]);
  });
}

type RuledScreen = {
  name: string;
  path: string;
  ready: (page: Page) => Promise<void>;
  signedIn?: boolean;
  fixtures?: (page: Page) => Promise<void>;
  /** The overlay this screen opens on purpose. It may cover what is behind it. */
  openOverlay?: string;
  /** Only a phone has this screen. */
  phoneOnly?: boolean;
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

async function filtersReady(page: Page): Promise<void> {
  await expectMapLoadingFrameReleased(page);
  await (await mobileMapShellControl(page, "filters")).click();
  await expect(page.locator(".mobileMapFilters")).toBeVisible();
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
  { name: "Home", path: "/?home=1", ready: readyOn("h1") },
  { name: "Map", path: "/map", ready: expectMapLoadingFrameReleased, fixtures: (page) => installMapFixtures(page) },
  { name: "Map with tube delays and a price limit", path: "/map?max=5.00", ready: tubeDelaysReady, fixtures: installTubeDelays },
  { name: "Search", path: "/map", ready: searchReady, fixtures: (page) => installMapFixtures(page), openOverlay: ".mapSearchSuggestPanel" },
  { name: "Map filters", path: "/map", ready: filtersReady, fixtures: (page) => installMapFixtures(page), openOverlay: ".mobileSharedSheet", phoneOnly: true },
  { name: "Venue sheet with prices", path: "/map?sel=venue-p7p18j", ready: venueSheetReady, fixtures: (page) => installMapFixtures(page), openOverlay: ".mapDrawer.right.open" },
  { name: "Pub with prices", path: "/pubs/venue-p7p18j", ready: pubPriceReady },
  { name: "Pub without prices", path: "/pubs/venue-60y3sa", ready: pubPriceReady },
  { name: "Pub Pal empty", path: "/pal/chat", ready: emptyPalReady, signedIn: true, fixtures: installPalChatFixture },
  { name: "Pub Pal answered", path: "/pal/chat", ready: answeredPalReady, signedIn: true, fixtures: installPalChatFixture },
  { name: "Social", path: "/social", ready: readyOn("h1.screenTitle"), signedIn: true },
  { name: "Tonight", path: "/tonight", ready: readyOn('[data-testid="tonight-screen"] h1'), signedIn: true, fixtures: installVibesFixtures },
  { name: "Plan", path: "/plan", ready: readyOn('main.planPage h1:has-text("Plan a night")'), signedIn: true, openOverlay: ".planCreateOverlay" },
];

function ruledScreens(viewports: { width: number; height: number }[], textScale: "large" | null): void {
  for (const viewport of viewports) {
    for (const screen of RULED_SCREENS.filter((ruled) => viewport.width <= 640 || !ruled.phoneOnly)) {
      test(`${screen.name} keeps the screen rules at ${viewport.width}`, async ({ page }) => {
        await page.setViewportSize(viewport);
        await page.emulateMedia({ reducedMotion: "reduce" });
        await screen.fixtures?.(page);
        if (screen.signedIn) await signInForPlanner(page);
        const errors = watchPageErrors(page);
        const response = await page.goto(screen.path);
        expect(response?.status()).toBe(200);
        if (textScale) await expect(page.locator("html")).toHaveAttribute("data-text-scale", textScale);
        await screen.ready(page);
        if (!screen.path.startsWith("/map")) expect(errors).toEqual([]);
        await expectScreenRules(page, { openOverlay: screen.openOverlay });
      });
    }
  }
}

ruledScreens([{ width: 390, height: 844 }, { width: 768, height: 1024 }, { width: 1440, height: 900 }], null);

// A phone has the least room, so large text is held there. The root size is
// set before the first script runs, because the app reads it as the page loads.
test.describe("with large text", () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      const enlarge = () => {
        if (!document.documentElement) return false;
        document.documentElement.style.fontSize = "150%";
        return true;
      };
      if (!enlarge()) {
        new MutationObserver((_, observer) => {
          if (enlarge()) observer.disconnect();
        }).observe(document, { childList: true });
      }
    });
  });
  ruledScreens([{ width: 390, height: 844 }], "large");
});
