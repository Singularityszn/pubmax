import { expect, test } from "@playwright/test";

import { installDeterministicMapBasemap } from "./helpers/mapNetworkFixtures";
import { openPlanSuggestions, sortDescribeFirst } from "./helpers/planDescribeFirst";
import { signInForPlanner } from "./helpers/authDoubles";
// The route strip needs a real WebGL2 context, so this spec belongs to the
// chromium-gl project. With the generator stubbed, the strip must keep the
// route map through a swap and a reload.

test.use({ serviceWorkers: "block" });

test("a failed route map leaves the generated stops editable", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const strip = page.getByTestId("plan-route-strip");
  const engine = /\/vendor\/maplibre\/[^/]+\/maplibre-gl\.mjs(?:\?.*)?$/;
  await page.route(engine, async (route) => {
    await strip.waitFor({ state: "attached" });
    await route.abort("failed");
  });
  await page.goto("/plan");
  const [result] = await Promise.all([
    sortDescribeFirst(page, "Quiet in Clapham for 4, not pricey", { stopCount: 3 }),
    page.waitForEvent("requestfailed", (request) => engine.test(request.url())),
  ]);
  expect(result.status()).toBe(200);
  const { stops } = await result.json() as { stops: { venueName: string }[] };
  const names = stops.map((stop) => stop.venueName);
  expect(names).toHaveLength(3);

  await expect(strip).toHaveCount(0);
  await expect(page.locator(".planStop__name")).toHaveText(names);
  await page.getByRole("button", { name: "Edit stops", exact: true }).click();
  await page.getByRole("button", { name: `Remove ${names[1]}`, exact: true }).click();
  await expect(page.locator(".planStop__name")).toHaveText([names[0]!, names[2]!]);
});

test("a Clapham swap keeps the route map, known prices and the alternative after reload", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installDeterministicMapBasemap(page);
  await page.addInitScript(() => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.localStorage.setItem("pubmaxx:analytics-consent:v1", "denied");
  });
  await signInForPlanner(page);
  const venues = [
    ["venue-yhodj6", "The Alexandra", 575],
    ["venue-11e0hkh", "The Belle Vue", 550],
    ["venue-e7wfn7", "The Coach & Horses", 600],
  ] as const;
  const alternative = { venueId: "venue-l5qye7", venueName: "The Bread & Roses" };
  await page.route(/\/data\/venues_slim\.json(?:\?|$)/, async (route) => {
    const response = await route.fetch();
    const index = await response.json();
    const rows = index.rows.map((row: Record<string, unknown>) => row.id === alternative.venueId
      ? { ...row, cheapestPrice: null, fairPint: null, zone: null, hasRecordedPrice: false }
      : row);
    await route.fulfill({ response, json: { ...index, rows } });
  });
  const stops = venues.map(([venueId, venueName, pence], position) => ({
    venueId, venueName, position, estimatedPintPricePence: pence,
    priceEvidence: { pence, confidenceState: "fresh", source: { label: "Menu", url: "https://example.com/menu", observedAt: "2026-10-02" } },
    alternatives: position === 2 ? [alternative] : [],
  }));
  const proofPayload = Buffer.from(JSON.stringify({ expiresAt: Date.now() + 3_600_000 })).toString("base64url");
  await page.route("**/api/plans/generate", (route) => route.fulfill({ json: {
    stops, grounded: true, groundingProof: `${proofPayload}.fixture`, operationKey: "fixture",
    inferredContext: { nightArea: "clapham", daypart: "evening", partyType: "friends", groupSize: 4,
      budget: "standard", stopCount: 3, atmosphere: [], foodNeeds: [], accessibilityNeeds: [], zeroProof: false,
      drinkCategory: null, budgetLimitPence: null, transportConstraints: [], wetherspoonsPreferred: false },
  } }));
  await page.goto("/plan");
  await openPlanSuggestions(page);
  await page.getByRole("textbox", { name: "Where, how many, what budget" }).fill("Three pubs in Clapham");
  await page.getByRole("button", { name: "Plan it", exact: true }).click();
  const summary = page.getByTestId("plan-route-summary");
  await expect(summary).toContainText("£17.25");
  const strip = page.getByTestId("plan-route-strip");
  await expect(strip.locator(".maplibregl-canvas")).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("priced-route.png") });
  await page.getByRole("button", { name: "Swap stop 3, currently The Coach & Horses" }).click();
  await expect(summary).toContainText("£11.25 for 2 priced stops");
  await expect(strip.getByRole("link")).toHaveAccessibleName(/The Alexandra, The Belle Vue, The Bread & Roses/);
  await expect(strip.locator(".maplibregl-canvas")).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("unpriced-swap.png") });
  await page.reload();
  await expect(summary).toContainText("£11.25 for 2 priced stops");
  await page.getByRole("button", { name: "Swap stop 3, currently The Bread & Roses" }).click();
  await expect(summary).toContainText("£17.25");
});
