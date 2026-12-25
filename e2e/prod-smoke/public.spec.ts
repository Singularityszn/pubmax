import { expect, test } from "@playwright/test";

import { asReturningVisitor, evidence, expectPaintedPins, watchPageErrors } from "./smokeSession";

// The read-only half of the production smoke suite. Every journey here only
// reads, so it runs with or without the smoke account.

// The Admiralty carries a Google Places address in data/places_enrichment.json,
// so its sheet proves that enrichment reached production. The Arnos Arms is
// the search target: one unambiguous name.
// Crosstown is a hand-checked row of the Shoreditch coffee pilot
// (data/coffee_pilot/shoreditch.json).

test.beforeEach(async ({ context }) => {
  await asReturningVisitor(context);
});

for (const city of [
  { path: "/map", name: "London" },
  { path: "/map/manchester", name: "Manchester" },
]) {
  test(`${city.name} map paints pins`, async ({ page }) => {
    const assertNoPageErrors = watchPageErrors(page);
    const response = await page.goto(city.path);
    expect(response?.status()).toBe(200);
    await expect(page).toHaveTitle(new RegExp(city.name));
    await expectPaintedPins(page);
    await evidence(page, `map-${city.name.toLowerCase()}`);
    assertNoPageErrors();
  });
}
