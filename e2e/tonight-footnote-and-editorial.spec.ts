import { test, expect } from "@playwright/test";
import { storeThemeChoice } from "./helpers/themeClock";
import { mockTonightSpine, openQuietNight } from "./helpers/tonightFixtures";

test("later listings keep the match footnote below the rows and smaller than their status", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.setFixedTime(new Date("2026-10-30T19:00:00Z"));
  await storeThemeChoice(page, "light");
  await mockTonightSpine(page, []);
  await page.route("**/api/out?**", (route) => route.fulfill({
    json: {
      status: "degraded", listingsStatus: "degraded", venueMatch: "unavailable",
      events: [{
        id: "later-listing-footnote", kind: "event", title: "Saturday comedy",
        placeName: "The Unlisted Room", startsAt: "2026-10-31T19:00:00Z",
        source: { label: "Ticketmaster", url: "https://www.ticketmaster.co.uk/event/fixture" },
        observedAt: "2026-10-30T18:00:00Z", confidence: "listed",
      }],
      openPlans: [], attribution: [], observedAt: {}, providers: [],
    },
  }));
  await page.goto("/tonight?day=tomorrow");
  const listings = page.locator('.outListings[data-day="tomorrow"]');
  const row = listings.getByTestId("out-listing-row");
  const notice = listings.getByTestId("out-venue-match-notice");
  await expect(row).toContainText("Saturday comedy");
  await expect(notice).toBeVisible();
  const geometry = await listings.evaluate((node) => {
    const status = node.querySelector('[data-testid="out-listing-count"]')!;
    const surface = node.querySelector('[data-testid="out-listing-surface"]')!;
    const footnote = node.querySelector('[data-testid="out-venue-match-notice"]')!;
    return {
      statusSize: Number.parseFloat(getComputedStyle(status).fontSize),
      footnoteSize: Number.parseFloat(getComputedStyle(footnote).fontSize),
      surfaceBottom: surface.getBoundingClientRect().bottom,
      footnoteTop: footnote.getBoundingClientRect().top,
    };
  });
  expect(geometry.footnoteSize).toBeGreaterThan(0);
  expect(geometry.footnoteSize).toBeLessThan(geometry.statusSize);
  expect(geometry.footnoteTop).toBeGreaterThanOrEqual(geometry.surfaceBottom);
});

test("Tonight mounts editorial picks with reduced motion and the map leaves them out", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.setFixedTime(new Date("2026-10-30T19:00:00Z"));
  await storeThemeChoice(page, "light");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.route("**/data/editorial/latest.json", (route) => route.fulfill({
    json: {
      version: 1, generatedAt: "2026-10-30T18:00:00Z", status: "ready",
      items: [{
        source_id: "leytonstoner", title: "Point Taproom opens",
        canonical_url: "https://leytonstoner.substack.com/p/point",
        published_at: "2026-10-30T17:00:00Z", excerpt: "A new tap in Leytonstone.",
        attribution_label: "Leytonstoner",
      }],
    },
  }));
  await openQuietNight(page);
  const rail = page.locator(".editorialRail");
  await expect(rail.getByRole("heading", { name: "Also this week" })).toBeVisible();
  await expect(rail.getByRole("link", { name: "Point Taproom opens" }))
    .toHaveAttribute("href", "https://leytonstoner.substack.com/p/point");
  await page.addStyleTag({ content: `
    @keyframes rail-test { to { opacity: 0.5; } }
    :where(.editorialRail, .editorialRailLink) {
      animation: rail-test 1s infinite;
      transition: opacity 1s;
    }
  ` });
  await expect(rail).toHaveCSS("animation-name", "rail-test");
  await expect(rail).toHaveCSS("transition-duration", "1s");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(rail).toHaveCSS("animation-name", "none");
  await expect(rail).toHaveCSS("transition-duration", "0s");
  const link = rail.getByRole("link", { name: "Point Taproom opens" });
  await expect(link).toHaveCSS("animation-name", "none");
  await expect(link).toHaveCSS("transition-duration", "0s");

  await page.goto("/map");
  await expect(page.locator(".mapStage")).toBeVisible();
  await expect(page.locator(".editorialRail")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Point Taproom opens" })).toHaveCount(0);
});
