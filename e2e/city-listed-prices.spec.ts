import { expect, test, type Page } from "@playwright/test";
import { HOW_WE_ESTIMATE_HREF, HOW_WE_ESTIMATE_LABEL, priceStandingLabel } from "@/lib/priceTier";
import { paintedPoints } from "./helpers/mapCameraProbe";
import { installDeterministicMapBasemap } from "./helpers/mapNetworkFixtures";
import { expectMapLoadingFrameReleased, expectMobileMapShellReady } from "./helpers/mobileMapShell";

// B3: the city map must agree with the landing's recorded prices.
test.use({ serviceWorkers: "block" });

test.beforeEach(async ({ page }) => {
  await installDeterministicMapBasemap(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => {
    localStorage.setItem("pubmax-tour-v1-done", "1");
    localStorage.setItem("pubmax_onboarding_dismissed", "1");
    localStorage.setItem("pubmax:map-first-visit-arrival:v1", "dismissed");
    localStorage.setItem("pubmax-theme", "light");
    localStorage.setItem("pubmaxx:analytics-consent:v1", "denied");
    sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
    sessionStorage.setItem("pubmax:citySuggestDismiss:v1", "1");
  });
});

async function capture(page: Page, name: string) {
  const path = test.info().outputPath(`${name}.png`);
  await page.screenshot({ path, animations: "disabled" });
  await test.info().attach(name, { path, contentType: "image/png" });
}

async function closePub(page: Page) {
  await expect(async () => {
    const close = page.getByRole("button", { name: "Close pub detail", exact: true });
    if (await close.isVisible()) await close.click();
    await expect(page).not.toHaveURL(/[?&]sel=/, { timeout: 1_000 });
    await expect(close).toHaveCount(0, { timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
}

async function paintedPin(page: Page, id: string, priceGbp?: number) {
  await expect(async () => {
    const pins = await page.evaluate(() => {
      const probe = (window as Window & {
        __pubmaxPaintedMapTapPoints?: { frame: () => Array<{ kind: string; id: string; priceGbp?: number }> };
      }).__pubmaxPaintedMapTapPoints;
      // A painted price does not need every remote basemap tile to finish.
      return probe?.frame() ?? [];
    });
    expect(pins).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "pin", id, ...(priceGbp === undefined ? {} : { priceGbp }) }),
    ]));
  }).toPass({ timeout: 30_000 });
}

/** The recorded figure the painted pin claims. An estimate or an aged price claims none. */
async function paintedPinPrice(page: Page, id: string): Promise<number | null> {
  return page.evaluate((venueId) => {
    const probe = (window as Window & { __pubmaxPaintedMapTapPoints?: { frame: () => Array<{ id: string; priceGbp?: number }> } }).__pubmaxPaintedMapTapPoints;
    return probe?.frame().find(pin => pin.id === venueId)?.priceGbp ?? null;
  }, id);
}

// A listed price stops being current after LISTED_MAX_AGE_DAYS, so the pub
// that leads Manchester moves with the calendar. The landing row is the oracle:
// the sheet, the pin and its card must agree with whichever it names.
test("Manchester landing, pub sheet, pin and pin card agree on the landing's listed pint", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/", { waitUntil: "domcontentloaded" });
  const row = page.locator('[data-city="manchester"]');
  await expect(row).not.toContainText("Source read");
  const link = row.locator(".lpHuntCityPub a");
  const name = await link.innerText();
  const id = new URL((await link.getAttribute("href"))!, "http://local").searchParams.get("sel")!;
  const price = (await row.locator(".lpHuntCityPrice").innerText()).trim();
  await row.scrollIntoViewIfNeeded();
  await capture(page, "manchester-landing");
  await link.click();
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  await expect(page.locator(".venueInspector")).toContainText(price);
  await expectMapLoadingFrameReleased(page);
  await capture(page, "manchester-sourced-sheet");
  await closePub(page);
  await expectMobileMapShellReady(page);
  await paintedPin(page, id, Number(price.replace("£", "")));
  const card = page.locator(".explorePinCard");
  await expect(async () => {
    if (await card.count()) return;
    const pin = (await paintedPoints(page)).find((mark) => mark.kind === "pin" && mark.id === id);
    expect(pin).toBeDefined();
    if (!pin) return;
    await page.mouse.click(pin.x, pin.y);
    await expect(card).toHaveCount(1, { timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  await expect(card.locator(".explorePinPrice")).toContainText(price);
  await test.info().attach("landing-price-oracle", {
    body: JSON.stringify({ name, id, price }),
    contentType: "application/json",
  });
  await expect(page.locator(".cityPubsOnlyNote")).toContainText("Few prices here yet.");
  await capture(page, "manchester-priced-pin-card");
});

for (const city of ["bath", "birmingham", "bristol", "cambridge", "durham", "glasgow", "leeds", "liverpool", "llandudno", "oxford"]) {
  test(`${city} map agrees with the landing's recorded pint, or never calls an aged one current`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto("/", { waitUntil: "domcontentloaded" });
    const row = page.locator(`.lpHuntCityRow[data-city="${city}"]`);
    await expect(row).toBeVisible();
    // A city whose listed prices are all past LISTED_MAX_AGE_DAYS dates its
    // newest old price instead. Which kind a city is moves with the calendar.
    const aged = row.locator('[data-price-age="old"]');
    const isAged = (await aged.count()) > 0;
    const link = isAged ? aged.locator("a").first() : row.locator(".lpHuntCityPub a");
    const example = {
      city,
      aged: isAged,
      name: await link.innerText(),
      href: (await link.getAttribute("href"))!,
      price: isAged ? null : (await row.locator(".lpHuntCityPrice").innerText()).trim(),
    };
    await page.goto(`/map/${city}`, { waitUntil: "domcontentloaded" });
    await expectMapLoadingFrameReleased(page);
    const id = new URL(example.href, "http://local").searchParams.get("sel")!;
    const listed = page.locator(`.mapSplitList [data-venue-id="${id}"]`);
    if (example.price) {
      await expect(page.locator(".cityPubsOnlyNote")).toContainText("Few prices here yet.");
      await expect(listed).toContainText(example.price);
    }
    await listed.click();
    await expect(page.getByRole("heading", { name: example.name, exact: true })).toBeVisible();
    if (example.price) {
      await closePub(page);
      await paintedPin(page, id, Number(example.price.replace("£", "")));
    } else {
      // The selected pin always draws, and an aged price is no figure it may claim.
      await paintedPin(page, id);
      expect(await paintedPinPrice(page, id)).toBeNull();
      await closePub(page);
    }
    await capture(page, `${city}-landing-pint-on-the-map`);
    await test.info().attach("landing-price-oracle", { body: JSON.stringify(example), contentType: "application/json" });
  });
}

// Since #3103 a pub with no recorded price shows a sampled estimate on purpose.
// The estimate must say it is one everywhere, and must never pass for a recorded price.
test("an unpriced Manchester pub shows a marked estimate, never a recorded price", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/map/manchester", { waitUntil: "domcontentloaded" });
  await expectMapLoadingFrameReleased(page);
  const bank = page.locator('.mapSplitList [data-venue-id]').filter({ hasText: /^The Bank/ });
  await expect(bank).toContainText(/est\. £\d/);
  await expect(bank).toContainText(priceStandingLabel("estimate"));
  const id = (await bank.getAttribute("data-venue-id"))!;
  await bank.click();
  await expect(page.getByRole("heading", { name: "The Bank", exact: true })).toBeVisible();
  await expect(page.getByText("Loading full pub details…", { exact: true })).toHaveCount(0);
  // One sheet, one estimate legend. The action card owns it, beside its bare
  // "est." figure. The Overview pill says "Estimated" and links the method.
  const legend = page.locator("[data-estimate-legend]");
  await expect(legend).toHaveCount(1);
  await expect(page.locator(".venueActionCard [data-estimate-legend]")).toBeVisible();
  await expect(legend.getByRole("link")).toHaveAttribute("href", HOW_WE_ESTIMATE_HREF);
  await expect(page.locator(".trustPillRow").getByRole("link", { name: HOW_WE_ESTIMATE_LABEL, exact: true }))
    .toHaveAttribute("href", HOW_WE_ESTIMATE_HREF);
  // The selected pin always draws. The probe's price is the recorded figure a
  // pin may claim, so an estimate has none.
  await paintedPin(page, id);
  expect(await paintedPinPrice(page, id)).toBeNull();
  await capture(page, "manchester-estimated-pub-sheet-and-pin");
  await closePub(page);
});
