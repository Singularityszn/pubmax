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
  // coordinates without making a claim about price coverage.
  await field.fill("Sheffield");
  const sheffield = townList.locator("a").first();
  await expect(sheffield).toHaveAttribute(
    "href", await indexedArrivalHref(page.request, "Sheffield"),
  );
  await expect(sheffield).toContainText("Pub map");
  await expect(sheffield).not.toContainText("No prices");
});

// DEFECT (UI test, 2026-09-12, 390x844): the ODbL credit the town answer owes
// printed its tail under the floating create action, so "ODbL." and the full
// stop were painted beneath the button. A licence line is the one line that may
// never be partly hidden. The floating create action has since left with the
// five-tab dock (captain, 1 Nov 2026), and the credit's tap floor no longer
// grows its line box into the tab bar's band. Rendered geometry is what
// proves it, never the stylesheet's text.
test("the town answer's licence credit is clear of the floating chrome", async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 390, height: 844 });

  await page.goto("/places");
  const field = page.locator(".placesSearchInput");
  const credit = page.locator(".placesTownSource");

  // Alresford returns three rows, which is what put the credit in the floating
  // stack's band in the first place.
  await expect(async () => {
    await field.fill("Alresford");
    await expect(credit).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });

  await expect(page.getByRole("list", { name: "Places" }).getByRole("link")).toHaveCount(3);
  await credit.getByRole("link", { name: "Data credits", exact: true }).scrollIntoViewIfNeeded();
  await credit.evaluate((node) => node.scrollIntoView({ block: "center" }));
  const probe = await page.evaluate(() => {
    const line = document.querySelector(".placesTownSource");
    if (!line) return null;
    const range = document.createRange();
    range.selectNodeContents(line);
    const rects = [...range.getClientRects()];
    const covering = [...document.querySelectorAll("body *")]
      .filter((element) => {
        const style = getComputedStyle(element);
        if (style.position !== "fixed") return false;
        if (style.visibility === "hidden" || style.display === "none") return false;
        const box = element.getBoundingClientRect();
        if (box.width === 0 || box.height === 0) return false;
        return rects.some(
          (rect) =>
            box.left < rect.right &&
            box.right > rect.left &&
            box.top < rect.bottom &&
            box.bottom > rect.top,
        );
      })
      .map((element) => element.className.toString());
    const paintsItsOwnText = rects.every((rect) =>
      line.contains(
        document.elementFromPoint(
          (rect.left + rect.right) / 2,
          (rect.top + rect.bottom) / 2,
        ),
      ),
    );
    // The link inside it still answers the tap floor.
    const links = [...line.querySelectorAll("a")].map((link) => ({
      href: link.getAttribute("href"), height: link.getBoundingClientRect().height,
    }));
    return { covering, paintsItsOwnText, links };
  });

  expect(probe).not.toBeNull();
  expect(probe?.covering).toEqual([]);
  expect(probe?.paintsItsOwnText).toBe(true);
  expect(probe?.links).toHaveLength(2);
  expect(probe?.links.map((link) => link.href)).toEqual(["https://www.openstreetmap.org/copyright", "/credits"]);
  for (const link of probe!.links) expect(link.height).toBeGreaterThanOrEqual(44);
});
