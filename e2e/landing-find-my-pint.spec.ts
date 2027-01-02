import { expect, test, type Page } from "@playwright/test";

import { installAuthDoubles } from "./helpers/authDoubles";

import {
  LANDING_FIRST_RUN_HREF,
  LANDING_NEAR_NAME,
  LANDING_NEAR_HREF,
  NEAR_FIRST_RUN_CHIP_NAME,
} from "./helpers/landingHero";

// The live desktop browser reserves a scrollbar gutter, including at phone
// viewport widths. Playwright hides it by default and misses that layout.
test.use({
  launchOptions: async ({ browserName, launchOptions }, provide) => {
    if (browserName !== "chromium" || launchOptions.ignoreDefaultArgs === true) {
      await provide(launchOptions);
      return;
    }
    const ignored = Array.isArray(launchOptions.ignoreDefaultArgs) ? launchOptions.ignoreDefaultArgs : [];
    await provide({ ...launchOptions, ignoreDefaultArgs: [...new Set([...ignored, "--hide-scrollbars"])] });
  },
});

// Permanent one-action hierarchy (captain 2026-09-03, issue #1354; 2026-09-04,
// issue #1357; rebuilt 2026-09-07). No build flag changes this contract: the
// hero has one primary and two quiet links. The phone keeps the desktop order.

async function openLanding(page: Page, viewport: { width: number; height: number }) {
  await page.setViewportSize(viewport);
  await page.addInitScript(() => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
  });
  const response = await page.goto("/?home=1");
  expect(response?.status()).toBe(200);
  if (viewport.width >= 768) {
    await expect(page.locator("#dp-hero-title")).toBeVisible();
  } else {
    await expect(
      page.getByRole("heading", {
        name: "Find the cheapest drinks near you",
        exact: true,
      }),
    ).toBeVisible();
  }
}

// The landing bar is the first navigation most strangers read, so it speaks the
// app's own vocabulary and leads with the loop. Social is a main tab, so the
// bar carries it once, and the footer keeps its own link.
test("landing nav speaks the app's vocabulary and the footer keeps Social", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-12-01T20:00:00Z"));
  await openLanding(page, { width: 1440, height: 900 });

  const nav = page.locator(".dpNavPill");
  await expect(nav.getByRole("link", { name: "Explore", exact: true })).toHaveAttribute("href", "/map");
  await expect(nav.getByRole("link", { name: "Vibes", exact: true })).toHaveAttribute("href", "/tonight");
  await expect(nav.locator('a[href^="/social"]')).toHaveCount(1);
  await expect(nav.locator('a[href^="/moment"]')).toHaveCount(0);

  const footerSocial = page
    .locator(".lpFooterCol")
    .getByRole("link", { name: "Social", exact: true });
  await expect(footerSocial).toHaveCount(1);
});

test("Plan entry works signed out", async ({ page }) => {
  await installAuthDoubles(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?home=1");

  const planCta = page.locator("a.dpPlan");
  await expect(planCta).toHaveAttribute("href", "/plan");
  await planCta.click();
  await expect(page).toHaveURL(new URL("/plan", page.url()).href);
});

test("a drink and a budget on the glass open the map with both", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?home=1");

  const drinks = page.getByRole("group", { name: "Choose a drink" });
  const prosecco = drinks.getByRole("button", { name: "Prosecco" });
  await expect(async () => {
    await prosecco.click();
    await expect(prosecco).toHaveAttribute("aria-pressed", "true", { timeout: 1_000 });
  }).toPass();
  await page.getByRole("slider", { name: "Drink budget for Prosecco" }).press("End");

  // A budget from a dearer drink must not open the map with no limit at all.
  await drinks.getByRole("button", { name: "Cider" }).click();
  const slider = page.getByRole("slider", { name: "Drink budget for Cider" });
  await expect(slider).toHaveAttribute("aria-valuenow", "8");
  const show = page.locator(".dpShowPubs");
  await expect(show).toHaveText(/^Show [\d,]+ London pubs$/);
  await show.click();
  await expect(page).toHaveURL((url) => url.pathname === "/map"
    && url.searchParams.get("sub") === "beer-cider" && url.searchParams.get("max") === "8.00");
});

test.describe("landing hierarchy", () => {
  test("a budget shows real pubs inside it and opens the map with it", async ({ page }) => {
    await openLanding(page, { width: 390, height: 844 });
    const pubs = page.getByRole("list", { name: "Pubs in your budget" }).getByRole("listitem");
    const map = page.locator(".lpHero [data-primary-action] a");

    for (const budget of [5, 7]) {
      const chip = page.getByRole("button", { name: `£${budget}.00`, exact: true });
      if (budget !== 5) {
        await expect(async () => {
          await chip.click();
          await expect(map).toHaveAttribute("href", "/map?max=7.00", { timeout: 1_000 });
        }).toPass();
      }
      await expect(chip).toHaveAttribute("aria-pressed", "true");
      await expect(pubs).toHaveCount(3);
      for (const text of await pubs.allInnerTexts()) {
        const price = Number(/£(\d+\.\d{2})/.exec(text)?.[1]);
        expect(price).toBeGreaterThan(0);
        expect(price).toBeLessThanOrEqual(budget);
      }
    }
    await expect(pubs.first().getByRole("link")).toHaveAttribute("href", /^\/map\?sel=venue-/);
  });

  // Owner decision 16 Oct 2026: the primary answers in ONE tap for everyone. A
  // first-time visitor (no seen mark) lands on /near, not on a five-step
  // setup; refusing location still answers from a patch with the area chips
  // to hand, and the setup is offered there as a chip, never as a gate.
  test("a first-time visitor's one tap answers on /near, even with location refused, at 390", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => {
      window.localStorage.removeItem("pubmax-tour-v1-done");
      window.localStorage.removeItem("pubmax-tour-v2-done");
      window.localStorage.removeItem("pubmax:nightPatch:v1");
      window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
      Object.defineProperty(navigator, "geolocation", {
        configurable: true,
        value: {
          getCurrentPosition: (_ok: PositionCallback, fail: PositionErrorCallback) =>
            fail({ code: 1, PERMISSION_DENIED: 1 } as GeolocationPositionError),
        },
      });
    });
    await page.goto("/?home=1");

    const near = page.locator(".lpHero .screenSecondary").getByRole("link", { name: LANDING_NEAR_NAME });
    await expect(near).toHaveAttribute("href", LANDING_NEAR_HREF);
    await near.click();

    await expect(page).toHaveURL(/\/near\?locate=1/);
    await expect(page.getByRole("heading", { name: "Fancy a pint?" })).toHaveCount(0);
    await expect(page.getByText("Location is off. Showing central London.")).toBeVisible({ timeout: 20_000 });
    await expect(page.locator(".nmnCard").first()).toBeVisible();

    const chip = page.getByRole("link", { name: NEAR_FIRST_RUN_CHIP_NAME, exact: true });
    await expect(chip).toHaveAttribute("href", LANDING_FIRST_RUN_HREF);
  });
});

