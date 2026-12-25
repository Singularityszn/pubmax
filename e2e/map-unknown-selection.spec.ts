import { expect, test, type Page } from "@playwright/test";
import { mobileMapShellControl } from "./helpers/mobileMapShell";
import { ARNOS_ARMS_ID } from "./helpers/arnosArms";

// Honesty for a bogus `?sel=`: show a quiet note, keep the map open, do not
// open a venue sheet. A real `?sel=` still opens the sheet.

const MOBILE = { width: 390, height: 844 };

const ALIASED_VENUE_ID = "venue-11h1ycl";
const CANONICAL_VENUE_ID = "venue-1g0tt6c";

const venuePortal = (page: Page) =>
  page.locator('.mobileSheetPortal[data-sheet-kind="venue"]');

async function dismissFirstRunChrome(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.localStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
  });
}

test.describe("unknown ?sel= honesty", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize(MOBILE);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await dismissFirstRunChrome(page);
  });

  test("a bogus ?sel= shows the quiet note and never opens the venue sheet", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await page.goto("/map?sel=the-dove-hammersmith");

    await expect(page.getByTestId("unknown-map-selection")).toBeVisible({
      timeout: 45_000,
    });
    await expect(page.getByTestId("unknown-map-selection")).toContainText(
      "That pub is not one we know.",
    );
    await expect(venuePortal(page)).toHaveCount(0);
    await expect.poll(() => new URL(page.url()).searchParams.has("sel")).toBe(false);

    await page.reload();
    await expect(page.getByTestId("unknown-map-selection")).toHaveCount(0);
  });

  for (const status of [429, 503]) {
    test(`a curated lookup failure ${status} closes its skeleton and recovers on reload`, async ({ page }) => {
      test.setTimeout(90_000);
      const id = "venue-s0go8s";
      let unavailable = true;
      let refused = 0;
      await page.route((url) => url.pathname === `/api/venue/${id}`, async (route) => {
        if (unavailable) {
          refused += 1;
          await route.fulfill({ status, json: { error: "Temporarily unavailable" } });
        } else {
          await route.continue();
        }
      });
      await page.goto(`/map?sel=${id}`);
      await expect(page.getByTestId("map-selection-lookup-failed")).toContainText(
        "We could not check that pub right now.", { timeout: 45_000 },
      );
      expect(refused).toBeGreaterThan(0);
      await expect(page.getByTestId("unknown-map-selection")).toHaveCount(0);
      await expect(venuePortal(page)).toHaveCount(0);
      await expect(page.getByText("Loading full venue details…")).toHaveCount(0);
      expect(new URL(page.url()).searchParams.get("sel")).toBe(id);

      const filters = page.locator('.mobileSheetPortal[data-sheet-kind="filters"]');
      const control = await mobileMapShellControl(page, "filters");
      await expect(async () => {
        await control.click();
        await expect(filters).toBeVisible({ timeout: 1_000 });
      }).toPass({ timeout: 20_000 });
      await page.goBack();
      await expect(filters).toHaveCount(0);
      await expect(venuePortal(page)).toHaveCount(0);
      expect(new URL(page.url()).searchParams.get("sel")).toBe(id);

      unavailable = false;
      await page.reload();
      await expect(venuePortal(page)).toBeVisible({ timeout: 45_000 });
      await expect(venuePortal(page)).toContainText("The Half Moon");
      await expect(page.getByText("Loading full venue details…")).toHaveCount(0);
      await expect(page.getByTestId("map-selection-lookup-failed")).toHaveCount(0);
      expect(new URL(page.url()).searchParams.get("sel")).toBe(id);
    });
  }

  test("an aliased ?sel= opens its canonical venue", async ({ page }) => {
    await page.goto(`/map?sel=${ALIASED_VENUE_ID}`);

    await expect(venuePortal(page)).toBeVisible({ timeout: 45_000 });
    await expect.poll(() => new URL(page.url()).searchParams.get("sel")).toBe(
      CANONICAL_VENUE_ID,
    );
    await expect(page.getByTestId("unknown-map-selection")).toHaveCount(0);
  });
});
