import { type Page } from "@playwright/test";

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

export async function mockTonightSpine(page: Page, rows: unknown[], servedAt = new Date().toISOString()) {
  await page.route("**/api/whats-on?**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        servedAt,
        rows,
        asOf: "2026-08-16T12:00:00.000Z",
        sourceObservedAt: "2026-08-16T12:00:00.000Z",
        sourceFreshnessKind: "dataset-generated",
      }),
    }),
  );
}
