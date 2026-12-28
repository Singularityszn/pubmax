import { expect, test } from "@playwright/test";

import { MAP_TITLE } from "../../lib/mapDisplayName";
import { asReturningVisitor, evidence, expectPaintedPins, watchPageErrors } from "./smokeSession";

// The read-only half of the production smoke suite. Every journey here only
// reads, so it runs with or without the smoke account.

test.beforeEach(async ({ context }) => {
  await asReturningVisitor(context);
});

for (const city of [
  // The default map uses the UK home headline. Its live region identifies London.
  { path: "/map", name: "London", title: `${MAP_TITLE} | PUBMAXX` },
  { path: "/map/manchester", name: "Manchester", title: /Manchester/ },
]) {
  test(`${city.name} map paints pins`, async ({ page }) => {
    const assertNoPageErrors = watchPageErrors(page);
    const response = await page.goto(city.path);
    expect(response?.status()).toBe(200);
    await expect(page).toHaveTitle(city.title);
    await expect(page.getByRole("region", { name: `Interactive pub map of ${city.name}`, exact: true })).toBeVisible();
    await expectPaintedPins(page);
    await evidence(page, `map-${city.name.toLowerCase()}`);
    assertNoPageErrors();
  });
}
