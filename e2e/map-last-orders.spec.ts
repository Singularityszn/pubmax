import { expect, test } from "@playwright/test";

const FRIDAY_2245 = new Date("2026-12-18T22:45:00Z");
// All three pubs are on the opening London map. Only the first stays open for another 30 minutes.
const HOURS = {
  version: 1,
  readOn: "2026-12-17",
  rows: [
    ["venue-1ufn31x", "The Nellie Dean", 51.515, -0.133, "Fr 12:00-23:15", ""],
    ["venue-1t8siin", "The Crown & Two Chairmen", 51.514, -0.133, "Fr 12:00-23:14", ""],
    ["venue-xiesdn", "The Dog & Duck", 51.514, -0.132, "Fr 12:00-23:30", "2025-12-17"],
  ],
};

test.use({
  serviceWorkers: "block",
  launchOptions: {
    args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
  },
});

test.beforeEach(async ({ page }) => {
  await page.route("**/data/last_orders/london_hours.json", (route) => route.fulfill({ json: HOURS }));
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.localStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
  });
});

test("the map arrives with Last orders on and narrows to pubs still open (390x844)", async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.setFixedTime(FRIDAY_2245);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));

  const response = await page.goto("/map?lastOrders=1");
  expect(response?.status()).toBe(200);

  const filtersButton = page.getByRole("button", { name: /^Filters/ });
  await expect(filtersButton).toBeVisible({ timeout: 45_000 });
  await expect(filtersButton).toHaveAttribute("aria-label", /last orders/);
  // Dark at night by default for a reader who never chose a theme.
  await expect(page.locator("html")).toHaveAttribute("data-night-theme", "1");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

  await filtersButton.click();
  const sheet = page.locator('.mobileSheetPortal[data-sheet-kind="filters"]');
  await expect(sheet).toBeVisible();
  const choice = sheet.getByRole("button", { name: "Last orders", exact: true });
  await expect(choice).toHaveAttribute("aria-pressed", "true");
  await expect(sheet).toContainText("recent OpenStreetMap hours");

  const status = sheet.getByRole("status").filter({ hasText: /matching/ });
  await expect(status).toHaveText("1 matching place loaded on the map.");

  // Turning it off gives every pin back. The night theme is the whole
  // page's, not the filter's, so the map stays dark.
  await choice.click();
  const refinements = sheet.locator(".mobileFilterDisclosure");
  if (await refinements.getAttribute("open") === null) await refinements.locator(":scope > summary").click();
  await expect(choice).toHaveAttribute("aria-pressed", "false");
  await sheet.getByRole("button", { name: "Close Prices and places", exact: true }).click();
  await expect(sheet).not.toBeVisible();
  await expect(filtersButton).toBeVisible();
  await expect(filtersButton).not.toHaveAttribute("aria-label", /last orders/);
  await expect(page.locator("html")).toHaveAttribute("data-night-theme", "1");
  expect(errors).toEqual([]);
});

test.describe("with the hours held back", () => {
  async function holdHours(page: import("@playwright/test").Page) {
    let release: () => void = () => {};
    let markRequested: () => void = () => {};
    const requested = new Promise<void>((resolve) => { markRequested = resolve; });
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route("**/data/last_orders/london_hours.json", async (route) => {
      markRequested();
      await gate;
      await route.fallback();
    });
    return { release, requested };
  }

  async function openFilters(page: import("@playwright/test").Page) {
    const filtersButton = page.getByRole("button", { name: /^Filters/ });
    await expect(filtersButton).toBeVisible({ timeout: 45_000 });
    await filtersButton.click();
    const sheet = page.locator('.mobileSheetPortal[data-sheet-kind="filters"]');
    await expect(sheet).toBeVisible();
    const refinements = sheet.locator(".mobileFilterDisclosure");
    if (await refinements.getAttribute("open") === null) await refinements.locator(":scope > summary").click();
    return sheet;
  }

  test("arriving by address with the hours delayed shows loading, never the unfiltered map", async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.clock.setFixedTime(FRIDAY_2245);
    const { release, requested } = await holdHours(page);
    await page.goto("/map?lastOrders=1");
    const sheet = await openFilters(page);
    await expect(sheet.getByRole("button", { name: "Last orders", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(sheet.getByRole("status").filter({ hasText: /matching|Loading/ })).toHaveText("Loading matching places…");
    await requested;
    await expect(sheet.getByRole("status").filter({ hasText: /matching|Loading/ })).toHaveText("Loading matching places…");
    release();
    const status = sheet.getByRole("status").filter({ hasText: /matching places? loaded/ });
    await expect(status).toHaveText("1 matching place loaded on the map.");
  });
});
