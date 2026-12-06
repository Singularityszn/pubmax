import { tapMapLogPrice } from "./helpers/mobileMapShell";
import { installDeterministicMapBasemap } from "./helpers/mapNetworkFixtures";
import { expect, test } from "@playwright/test";
import { LANDING_NEAR_NAME, LANDING_MAP_NAME } from "./helpers/landingHero";

const MOBILE = { width: 390, height: 844 };

test.describe("mobile landing entry", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize(MOBILE);
    await page.addInitScript(() => {
      window.localStorage.setItem("pubmax-tour-v1-done", "1");
      window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
    });
  });

  test("answers after one homepage tap", async ({ page, context }) => {
    await context.setGeolocation({ latitude: 51.5137, longitude: -0.132 });
    await page.goto("/?home=1", { waitUntil: "domcontentloaded" });
    await context.grantPermissions(["geolocation"], {
      origin: new URL(page.url()).origin,
    });

    // The near-me answer is the one primary, and it is the one-tap route to an
    // answer with no account and no wall in front of it.
    await page
      .locator(".lpHero .screenSecondary")
      .getByRole("link", { name: LANDING_NEAR_NAME })
      .click();

    await expect(page).toHaveURL(/\/near\?locate=1$/);
    // The answer itself: priced pubs within a walk, ranked cheapest first.
    await expect(page.locator(".nmnCard").first()).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole("navigation", { name: "Primary" })).toBeVisible();
    await expect(page.locator(".mobileTabBar").filter({ visible: true })).toBeVisible();
  });

  test("keeps direct Near idle and gives a shared patch priority", async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "geolocation", {
        configurable: true,
        value: {
          getCurrentPosition: () => {
            (window as Window & { __nearLocateCalls?: number }).__nearLocateCalls =
              ((window as Window & { __nearLocateCalls?: number }).__nearLocateCalls ?? 0) + 1;
          },
        },
      });
    });

    await page.goto("/near");
    await expect(page.getByRole("button", { name: "Find my pint", exact: true })).toBeVisible();
    await expect(page.locator(".nmnCard")).toHaveCount(0);

    await page.goto("/near?patch=soho&locate=1");
    await expect(page.locator(".nmnCard")).toHaveCount(5);
    expect(
      await page.evaluate(
        () => (window as Window & { __nearLocateCalls?: number }).__nearLocateCalls ?? 0,
      ),
    ).toBe(0);
  });

  test("answers honestly when location permission is denied", async ({ page }) => {
    await page.addInitScript(() => {
      window.localStorage.removeItem("pubmax:nightPatch:v1");
      Object.defineProperty(navigator, "geolocation", {
        configurable: true,
        value: {
          getCurrentPosition: (
            _success: PositionCallback,
            error: PositionErrorCallback,
          ) => {
            (window as Window & { __nearLocateCalls?: number }).__nearLocateCalls =
              ((window as Window & { __nearLocateCalls?: number }).__nearLocateCalls ?? 0) + 1;
            error({ code: 1, PERMISSION_DENIED: 1 } as GeolocationPositionError);
          },
        },
      });
    });

    await page.goto("/near?locate=1");
    await expect(
      page.getByRole("heading", { name: "Cheapest listed around central London" }),
    ).toBeVisible();
    await expect(page.getByText("Location's off, so here's central London. Not your patch?")).toBeVisible();
    await expect(page.locator(".nmnCard")).toHaveCount(5);
    await expect(page).toHaveURL(/patch=central/);
    expect(
      await page.evaluate(
        () => (window as Window & { __nearLocateCalls?: number }).__nearLocateCalls ?? 0,
      ),
    ).toBe(1);
  });

  test("routes the primary, the quiet doors and the map link where they say", async ({ page }) => {
    test.slow();
    await page.emulateMedia({ reducedMotion: "reduce" });
    await installDeterministicMapBasemap(page);
    await page.goto("/?home=1");

    const nearLink = page.locator(".lpHero .screenSecondary").getByRole("link", { name: LANDING_NEAR_NAME });
    // /near writes the answered patch back to the URL once it settles
    // (NearMeNow's syncPatchToUrl), so the landing's own href may already
    // carry `&patch=` by the time the assertion polls.
    await expect(async () => {
      if (await nearLink.isVisible()) await nearLink.click();
      await expect(page).toHaveURL(/\/near\?locate=1(?:&patch=[^&]+)?$/, { timeout: 2_000 });
    }).toPass({ timeout: 30_000 });
    await page.goto("/?home=1");

    // The map offers a price door that asks which pub first.
    const mapLink = page.locator(".lpHero .screenSecondary a").first();
    await expect(mapLink).toHaveText(LANDING_MAP_NAME);
    await expect(async () => {
      if (await mapLink.isVisible()) await mapLink.click();
      await expect(page).toHaveURL(/\/map$/, { timeout: 2_000 });
    }).toPass({ timeout: 30_000 });
    await tapMapLogPrice(page);
    const picker = page.locator(".logIntentFallback:visible");
    await expect(picker).toBeVisible({ timeout: 45_000 });
    await expect(picker.getByRole("button", { name: "Search pubs", exact: true })).toBeVisible();
    await expect(picker.getByRole("button", { name: "Near me", exact: true })).toBeVisible();
    await expect(page.locator(".spillPriceStep .priceStepper input")).toHaveCount(0);
    const pub = picker.locator(".logIntentNearbyBtn").first();
    const venueSheet = page.locator('.mobileSheetPortal[data-sheet-kind="venue"]');
    const pricesTab = venueSheet.getByRole("tab", { name: "Prices", exact: true });
    const logPrice = venueSheet.locator("#venuePanel-pints").getByRole("button", { name: /^Log what you paid at / });
    const priceInput = page.locator(".spillPriceStep .priceStepper input");
    await expect(async () => {
      if (await pub.isVisible()) await pub.click();
      await expect(pricesTab).toBeVisible();
    }).toPass({ timeout: 30_000 });
    await expect(async () => {
      await pricesTab.click();
      await expect(logPrice).toBeVisible();
    }).toPass({ timeout: 30_000 });
    await expect(async () => {
      if (await logPrice.isVisible()) await logPrice.click();
      await expect(priceInput).toBeVisible();
    }).toPass({ timeout: 30_000 });
    await expect(priceInput).toHaveValue("");
    await page.goto("/?home=1");

    await page.getByRole("navigation", { name: "Footer", exact: true }).getByRole("link", { name: "The map", exact: true }).click();
    await expect(page).toHaveURL(/\/map$/);
  });
});
