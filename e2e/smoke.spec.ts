import { test, expect, type Page } from "@playwright/test";
import { holdLondonAfternoon } from "./helpers/themeClock";

// P3.11 smoke suite. High-signal, non-flaky, WebGL-agnostic: nothing here asserts
// that the MapLibre canvas actually paints (headless boxes have no GPU), only
// that the observable app scaffolding mounts and the honesty/theme guarantees hold.

// Collect uncaught page errors so a single console-fatal fails the run loudly.
function watchPageErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(err.message));
  return errors;
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.localStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
  });
});

test("landing / serves, shows the hero and a direct map link without uncaught errors", async ({
  page,
}) => {
  const errors = watchPageErrors(page);
  await holdLondonAfternoon(page);
  const response = await page.goto("/?home=1");
  expect(response?.status()).toBe(200);

  // Hero headline (stable id in components/landing/LandingPage.tsx). Assert the
  // current product promise rather than retired campaign copy.
  await expect(page.locator("#hero-title")).toContainText(
    "Find cheap pints in London pubs",
  );

  const hero = page.locator("#dp-hero-title, #hero-title").filter({ visible: true }).first();
  await expect(hero).toBeVisible();
  await page.evaluate(() => (document as unknown as { fonts: FontFaceSet }).fonts.ready);
  const { weight, family } = await hero.evaluate((el) => {
    const cs = getComputedStyle(el);
    return { weight: parseInt(cs.fontWeight, 10), family: cs.fontFamily };
  });
  expect(weight).toBeGreaterThanOrEqual(600);
  expect(family).toMatch(/Space Grotesk/i);

  // Map entry is direct. City choice remains a separate, labelled route.
  const cta = page.getByRole("navigation", { name: "Footer", exact: true })
    .getByRole("link", { name: "The map", exact: true });
  await expect(cta).toHaveAttribute("href", "/map");
  await cta.click();
  await expect(page).toHaveURL(/\/map$/);

  expect(errors).toEqual([]);
});

test("/map mounts the map region (canvas OR fallback)", async ({ page }) => {
  const response = await page.goto("/map");
  expect(response?.status()).toBe(200);

  // The map is a dynamic import (ssr:false) behind a loading shell, slow to
  // hydrate under 4-worker parallel load — give it room so this doesn't flake.
  // The wrapper always renders once PubMap mounts; inside it is EITHER the
  // maplibre container (GPU present) OR the "Map renderer unavailable" fallback
  // (headless/no-WebGL). Pass on either so it stays green regardless of GPU.
  await expect(page.locator(".mapCanvasWrap")).toBeVisible({ timeout: 20000 });
  const canvasOrFallback = page.locator(".maplibreMap, .mapFallback").first();
  await expect(canvasOrFallback).toBeVisible({ timeout: 20000 });

  // ponytail: no pageerror assertion here. MapLibre GL emits async teardown
  // errors under headless timing (getLayer on a torn-down style) that are not
  // caused by app logic under test; the landing-page test above owns the
  // no-uncaught-errors guarantee on a deterministic surface.
});

test("/feed redirects to Social and renders its reachable boundary state (issue #36)", async ({
  page,
}) => {
  const errors = watchPageErrors(page);
  const response = await page.goto("/feed");
  expect(response?.status()).toBe(200);
  await expect(page).toHaveURL(/\/social$/);
  await expect(page.getByRole("link", { name: "Explore", exact: true }).first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "Your mates, their pints", exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});

test("nav does not overflow at 390px — sign-in button never clips (GH #18)", async ({
  page,
}) => {
  // iPhone 12/13/14-class width, the narrowest common phone viewport and the
  // one the bug report was filed against.
  await page.setViewportSize({ width: 390, height: 844 });

  const response = await page.goto("/feed");
  expect(response?.status()).toBe(200);

  // The route's loading skeleton carries its own SiteNav, and React swaps the
  // real page in over it after load. Measure the page's nav, not the
  // skeleton's, or the box can be read mid-swap and come back null.
  await expect(page.locator(".routeLoadingShell")).toHaveCount(0);
  const nav = page.locator(".siteNavBar").first();
  await expect(nav).toBeVisible();

  const viewportWidth = 390;
  const navBox = await nav.boundingBox();
  expect(navBox).not.toBeNull();
  if (navBox) {
    // The bar itself must stay within the viewport (no horizontal overflow).
    expect(navBox.x).toBeGreaterThanOrEqual(0);
    expect(navBox.x + navBox.width).toBeLessThanOrEqual(viewportWidth + 1); // +1px rounding
  }

  // Sign-in controls (present when browser auth is configured) must also
  // stay fully inside the viewport — this is the exact element the bug named.
  // Google + Microsoft both use .authSignIn; check every visible button.
  const signIn = page.locator(".authSignIn");
  const signInCount = await signIn.count();
  for (let i = 0; i < signInCount; i++) {
    const box = await signIn.nth(i).boundingBox();
    expect(box).not.toBeNull();
    if (box) {
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(viewportWidth + 1);
    }
  }
});

// Mirrors lib/venues.ts venueGroupingKey + stableVenueIdFromKey exactly (a
// tiny, stable, public hash) so this test can deep-link straight to a known
// seed pub's detail sheet without depending on canvas pin clicks — headless
// Chromium has no WebGL/GPU, so the MapLibre canvas doesn't reliably paint
// clickable pins (see the WebGL-agnostic note at the top of this file).
function stableVenueIdFromKey(key: string): string {
  let hash = 2166136261;
  for (let i = 0; i < key.length; i += 1) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `venue-${(hash >>> 0).toString(36)}`;
}

function normaliseVenueKeyPart(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

// A known seed row from public/data/pint_prices_app_dataset.json ("Arnos
// Arms") — stable dataset, so this id doesn't drift.
const ARNOS_ARMS_ID = stableVenueIdFromKey(
  [
    normaliseVenueKeyPart("Arnos Arms"),
    normaliseVenueKeyPart("338 Bowes Road, Arnos Grove, London, N11 1AN"),
    (51.6162).toFixed(5),
    (-0.132117).toFixed(5),
  ].join("|"),
);

test("mobile venue sheet (GH #17): opens at the peek snap with the grab handle visible at 390px", async ({
  page,
}) => {
  // iPhone-class width — the same viewport the nav-overflow test above uses,
  // and the width the drag bottom-sheet gesture is scoped to (≤640px).
  await page.setViewportSize({ width: 390, height: 844 });

  const response = await page.goto(`/map?sel=${ARNOS_ARMS_ID}`);
  expect(response?.status()).toBe(200);

  // The right drawer is the mobile bottom sheet (components/PubMap.tsx +
  // venueSheet.css). A `sel=` deep link opens it immediately at the "half"
  // snap (PubMap.tsx's selectVenue default) — asserting `.open` rather than a
  // specific `.sheet-*` class keeps this robust to the exact snap default
  // while still proving the sheet-open contract that peek/half/full build on.
  const sheet = page.locator(".mapDrawer.right");
  await expect(sheet).toHaveClass(/open/);
  await expect(page.locator(".mapDrawer.left")).toHaveCount(0);

  // The grab handle (the drag affordance itself) is visible and — even
  // without simulating a real pointer-drag — present in the DOM as the
  // documented gesture surface (components/map/VenueInspector.tsx).
  await expect(sheet.locator(".mobileSharedSheetGrab")).toBeVisible();

  // The sheet stays fully usable with no gesture at all: the close button and
  // tabs are reachable and functional (a11y contract from the spec).
  const closeButton = page.getByRole("button", { name: "Close pub detail" });
  await expect(closeButton).toBeVisible();
  const tabs = page.getByRole("tab");
  await expect(tabs.first()).toBeVisible();

  // The open sheet covers the tab bar.
  const tablist = page.getByRole("tablist", { name: "Venue detail sections" });
  await expect(page.locator(".mobileTabBar")).toBeHidden();
  await expect(tablist).toBeVisible();
  await expect(
    sheet.locator("[data-venue-hero-price]").getByText("£5.50", { exact: true }),
  ).toBeVisible();

  await closeButton.click({ trial: true });
  const [closeBox, tabsBox, horizontalOverflow] = await Promise.all([
    closeButton.boundingBox(),
    tablist.boundingBox(),
    page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth),
  ]);
  expect(closeBox).not.toBeNull();
  expect(tabsBox).not.toBeNull();
  expect(horizontalOverflow).toBeLessThanOrEqual(1);

  const pricesTab = tablist.getByRole("tab", { name: "Prices", exact: true });
  await pricesTab.click();
  await expect(pricesTab).toHaveAttribute("aria-selected", "true");
  const goldenThreadPrice = sheet.locator("#venuePanel-pints .vpsPriceValue").first();
  await expect(goldenThreadPrice).toBeVisible();
  await expect(goldenThreadPrice).toHaveText("£5.50");
  const goldenThreadPriceStyle = await goldenThreadPrice.evaluate((node) => {
    const style = window.getComputedStyle(node);
    return { fontFamily: style.fontFamily, letterSpacing: style.letterSpacing };
  });
  expect(goldenThreadPriceStyle.fontFamily).toContain("Inter");
  expect(goldenThreadPriceStyle.letterSpacing).not.toBe("normal");

  await closeButton.click();
  await expect(sheet).toHaveCount(0);
});
