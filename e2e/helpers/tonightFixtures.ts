import { expect, type Page } from "@playwright/test";

export async function mockReadyEmptyOut(page: Page) {
  await page.route("**/api/out?**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        status: "ready",
        events: [],
        openPlans: [],
        attribution: [],
        observedAt: {},
        providers: [],
      }),
    }),
  );
}

export async function mockTonightSpine(page: Page, rows: unknown[]) {
  await page.route("**/api/whats-on?**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        servedAt: new Date().toISOString(),
        rows,
        asOf: "2026-08-16T12:00:00.000Z",
        sourceObservedAt: "2026-08-16T12:00:00.000Z",
        sourceFreshnessKind: "dataset-generated",
      }),
    }),
  );
}

export async function openQuietNight(page: Page) {
  await mockTonightSpine(page, []);
  await mockReadyEmptyOut(page);
  await page.goto("/tonight");
  await expect(page.getByTestId("listings-skeleton")).toHaveCount(0, { timeout: 10_000 });
  await expect(page.getByTestId("tonight-screen")).toHaveAttribute(
    "data-listings-status",
    "empty",
  );
}
