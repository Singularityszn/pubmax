import { expect, test, type Page } from "@playwright/test";

import { expectLayoutSettled } from "./helpers/layoutSettled";
import { installDeterministicMapBasemap } from "./helpers/mapNetworkFixtures";
import { mobileMapShellControl } from "./helpers/mobileMapShell";

const PHONE = { width: 390, height: 844 };

/** Generous: this suite paints through a software rasteriser on a shared box. */
const ARRIVAL_TIMEOUT_MS = 90_000;

type PaintedPoint = {
  kind: "pin" | "cluster";
  id: string;
  x: number;
  y: number;
  lng: number;
  lat: number;
};

async function paintedPoints(page: Page): Promise<PaintedPoint[]> {
  return page.evaluate(() => {
    const probe = (window as unknown as {
      __pubmaxPaintedMapTapPoints?: () => PaintedPoint[];
    }).__pubmaxPaintedMapTapPoints;
    return probe ? probe() : [];
  }) as Promise<PaintedPoint[]>;
}

async function openFairPint(page: Page) {
  await installDeterministicMapBasemap(page);
  const response = await page.goto("/map");
  expect(response?.status()).toBe(200);
  await expect(page.locator(".maplibreMap canvas").first()).toBeVisible({
    timeout: ARRIVAL_TIMEOUT_MS,
  });
  await (await mobileMapShellControl(page, "price", ARRIVAL_TIMEOUT_MS)).click();
  await page
    .locator('.mobileSheetPortal[data-sheet-kind="layers"]:visible')
    .getByRole("button", { name: "Draw a route by price", exact: true })
    .click();
  const card = page.locator(".fairPintCard:not([data-fair-prelude])");
  await expect(card).toBeVisible();
  return card;
}

test.use({ hasTouch: true, viewport: PHONE, isMobile: true, serviceWorkers: "block" });

test.describe("the phone fair-pint card", () => {
  // Each wait above is allowed ARRIVAL_TIMEOUT_MS, but the project's 30 s test
  // budget cut them short: on a slow software-GL runner the card and its pins
  // arrived, and the test ran out of time while the card was still settling
  // (#2276, Browser layout pins 3/3). The budget now covers the waits the
  // spec already declares.
  test.describe.configure({ timeout: 2 * ARRIVAL_TIMEOUT_MS });

  test("closes the fair-pint card without breaking map paint", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const card = await openFairPint(page);
    await expect.poll(async () => (await paintedPoints(page)).length, {
      timeout: ARRIVAL_TIMEOUT_MS,
    }).toBeGreaterThan(0);
    await expectLayoutSettled(card);

    await card.getByRole("button", { name: "Close", exact: true }).click();
    await expect(card).toHaveCount(0);
    await expectLayoutSettled(page.locator(".maplibreMap"));
    await expect.poll(async () => (await paintedPoints(page)).length).toBeGreaterThan(0);
    expect(errors).toEqual([]);
  });

  test("keeps the fair-pint card under a quarter of the phone screen", async ({ page }) => {
    const card = await openFairPint(page);
    // The count line is one or two lines once prices answer; measure the answer.
    await expect(card.locator(".fairPintCount")).toContainText("or less", { timeout: ARRIVAL_TIMEOUT_MS });
    await expectLayoutSettled(card);
    const box = await card.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.height).toBeLessThan(PHONE.height / 4);
    for (const control of await card.getByRole("button").all()) {
      const target = await control.boundingBox();
      expect(target!.height).toBeGreaterThanOrEqual(44);
    }
  });

  test("the lower slider edge changes the budget without asking for location", async ({ page }) => {
    const card = await openFairPint(page);
    await expect(card.locator(".fairPintCount")).toContainText("or less", { timeout: ARRIVAL_TIMEOUT_MS });
    await expectLayoutSettled(card);
    const slider = card.getByRole("slider", { name: "Fair pint price" });
    const before = Number(await slider.inputValue());
    const box = await slider.boundingBox();
    expect(box).not.toBeNull();
    await page.touchscreen.tap(box!.x + box!.width - 30, box!.y + box!.height - 2);
    await expect.poll(async () => Number(await slider.inputValue())).toBeGreaterThan(before);
    await expect(card.getByRole("button", { name: "Use my location", exact: true })).toBeVisible();
  });
});
