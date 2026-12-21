import { expect, test, type Page } from "@playwright/test";

const SEED_VENUE_ID = "venue-16pnwmm";
const HEIGHT = 844;

function watchPageErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  return errors;
}

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.route("**/api/visit-reports?*", (route) =>
    route.fulfill({ json: { status: "ready", reports: [] } }),
  );
  await page.addInitScript(() => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.localStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.localStorage.removeItem("pubmax_handle");
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
  });
});

for (const [width, theme] of [[320, "light"], [390, "dark"]] as const) {
  test(`${width}px ${theme}: visit fields stay gated and Not now returns focus`, async ({ page }) => {
    const errors = watchPageErrors(page);
    await page.setViewportSize({ width, height: HEIGHT });
    await page.addInitScript((choice) => localStorage.setItem("pubmax-theme", choice), theme);

    const response = await page.goto(`/map?sel=${SEED_VENUE_ID}`);
    expect(response?.status()).toBe(200);
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);

    const sheet = page.locator('.mobileSheetPortal[data-sheet-kind="venue"]');
    await expect(sheet).toBeVisible({ timeout: 60_000 });
    await expect(
      page.getByRole("status", { name: "Loading the London pub map." }),
    ).toBeHidden({ timeout: 30_000 });
    await page.locator("#venueTab-story").click();

    const story = page.locator("#venuePanel-story");
    await expect(story).toBeVisible();
    const lane = story.locator(".visitReportPanel");
    await expect(lane).toBeVisible();
    const gate = lane.getByRole("button", { name: "Sign in to write a visit" });
    await expect(gate).toBeVisible();
    expect((await gate.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);

    await expect(lane.getByLabel("When were you there?")).toHaveCount(0);
    await expect(lane.getByLabel("One short account")).toHaveCount(0);
    await expect(lane.getByLabel("Your contributor handle")).toHaveCount(0);
    await expect(
      lane.getByRole("button", { name: "Add visit account" }),
    ).toHaveCount(0);

    expect(
      await lane.locator('[aria-label*="star" i], .starRating').count(),
    ).toBe(0);
    const fits = await lane.evaluate(
      (element) => element.scrollWidth <= element.clientWidth + 1,
    );
    expect(fits).toBe(true);

    await gate.click();
    const dialog = page.getByRole("dialog", { name: "Sign in to contribute" });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("Account needed");
    const notNow = dialog.getByRole("button", { name: "Not now" });
    await expect(notNow).toBeVisible();
    await notNow.scrollIntoViewIfNeeded();

    const dock = page.locator(".mobileTabBar");
    await expect(dock).toBeHidden();
    await expect.poll(() => dock.evaluate((bar) => bar.closest("[inert]") !== null)).toBe(true);
    const dockLayer = await dock.evaluate((bar) => Number(getComputedStyle(bar).zIndex));
    const modalLayer = await dialog.evaluate((panel) => Number(getComputedStyle(panel.parentElement!).zIndex));
    expect(modalLayer, "The modal must paint above the inert navigation").toBeGreaterThan(dockLayer);
    const box = await notNow.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.height).toBeGreaterThanOrEqual(44);
    expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.y + box!.height).toBeLessThanOrEqual(HEIGHT);
    expect(await notNow.evaluate((button) => {
      const rect = button.getBoundingClientRect();
      const xs = [rect.left + 8, rect.left + rect.width / 2, rect.right - 8];
      const ys = [rect.top + 8, rect.top + rect.height / 2, rect.bottom - 8];
      return xs.every((x) => ys.every((y) => button.contains(document.elementFromPoint(x, y))));
    }), "The entire Not now button must paint above navigation").toBe(true);

    await notNow.click();
    await expect(dialog).toBeHidden();
    await expect(gate).toBeFocused();
    expect(errors).toEqual([]);
  });
}
