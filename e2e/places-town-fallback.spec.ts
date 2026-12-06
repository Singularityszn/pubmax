import { expect, test, type APIRequestContext } from "@playwright/test";

// The served UK place index is the contract the arrival href is built from, so
// the expected coordinates are read from it rather than copied in. A data
// refresh that moves a locality's point must not turn this walk red.
async function indexedArrivalHref(
  request: APIRequestContext,
  name: string,
): Promise<string> {
  const response = await request.get("/data/uk_base/places.json");
  expect(response.ok()).toBe(true);
  const index = (await response.json()) as {
    places: [string, number, number, string, string][];
  };
  const rows = index.places.filter(([placeName]) => placeName === name);
  expect(rows).toHaveLength(1);
  const [, lat, lng] = rows[0];
  return `/map?place=${encodeURIComponent(name)}&lat=${lat}&lng=${lng}`;
}

// The consolidation moved the picker to /places and retired /choose-city. The
// old address answered a town nobody prices by reading the UK place index and
// offering the base map where that town is, so the picker owes the same answer
// or the move is a capability loss with a redirect on top.
//
// The walk is the whole path: the OLD address, the 308, and the arrival.
test("a town typed at the picker still opens its own arrival", async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 390, height: 844 });

  const response = await page.goto("/choose-city?focus=search");
  expect(response?.status()).toBe(200);
  expect(new URL(page.url()).pathname).toBe("/places");

  const field = page.locator(".placesSearchInput");
  const townList = page.locator(".placesTownList");

  // Didsbury is Manchester, and a place inside a city we ship keeps that city's
  // guide rather than being offered as an unpriced elsewhere.
  await expect(async () => {
    await field.fill("Didsbury");
    await expect(townList).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  const didsbury = townList.locator("a").first();
  await expect(didsbury).toHaveAttribute("href", "/map/manchester");
  await expect(didsbury).toContainText("Didsbury");

  // Chester is not a substring shortcut to Manchester. The town remains a result.
  await field.fill("Chester");
  const chester = townList.locator("a").filter({
    has: page.locator(".placesCityName", { hasText: /^Chester$/ }),
  });
  await expect(chester).toHaveCount(1);
  await expect(chester).toHaveAttribute(
    "href", await indexedArrivalHref(page.request, "Chester"),
  );

  // Sheffield is nobody's city pack, so it lands on the base map at its own
  // coordinates. The place index holds no prices, so the row makes no price claim.
  await field.fill("Sheffield");
  const sheffield = townList.locator("a").first();
  await expect(sheffield).toHaveAttribute(
    "href", await indexedArrivalHref(page.request, "Sheffield"),
  );
  await expect(sheffield).not.toContainText(/no prices/i);
});
