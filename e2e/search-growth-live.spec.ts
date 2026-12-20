import { expect, test } from "@playwright/test";
import { installDeterministicMapBasemap } from "./helpers/mapNetworkFixtures";
import { capturePage } from "./helpers/paintedFrame";

test("Victoria and Victorian Soho open their advertised map journeys", async ({ page }, info) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.addInitScript(() => {
    localStorage.setItem("pubmax-theme", "light");
    localStorage.setItem("pubmax:map-first-visit-arrival:v1", "dismissed");
    localStorage.setItem("pubmax_onboarding_dismissed", "1");
    sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
  });
  await installDeterministicMapBasemap(page);
  await page.goto("/routes/victorian-soho");
  await page.getByRole("link", { name: "Plan the Victorian Soho crawl on the map" }).click();
  await expect(page).toHaveURL(/\/map\?mode=build&pubs=/);
  await expect(page.locator(".mapCanvasWrap")).toHaveAttribute("data-route-stops", "5", { timeout: 60_000 });
  await expect(page.locator(".mapLoading")).toHaveCount(0, { timeout: 60_000 });
  await capturePage(page, { path: info.outputPath("soho-map-arrival.png") });
  await page.goto("/area/victoria");
  await page.getByRole("link", { name: "Open Victoria on the map" }).click();
  await expect(page).toHaveURL(/\/map\?area=victoria/);
  await expect(page.locator(".mapCanvasWrap")).toBeVisible();
  await expect(page.locator(".mapLoading")).toHaveCount(0, { timeout: 60_000 });
  await capturePage(page, { path: info.outputPath("victoria-map-arrival.png") });
});

for (const width of [390, 1440]) {
  test(`public discovery keeps planning and working crawl links at ${width}px`, async ({ page }, info) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width, height: 1000 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.addInitScript(() => localStorage.setItem("pubmax-theme", "light"));
    await page.goto("/?home=1");
    await expect(page.getByRole("link", { name: "Plan a night", exact: true }).first()).toHaveAttribute("href", "/plan");
    // From 768px the pour hero's map link carries the poured budget.
    await expect(page.getByRole("link", { name: /^Open the map(?: →)?$/u })).toHaveAttribute(
      "href",
      width >= 768 ? /^\/map\?max=\d+\.\d{2}$/ : "/map",
    );
    await capturePage(page, { path: info.outputPath(`home-${width}.png`), fullPage: true });
    await page.getByRole("link", { name: "London pub crawl routes", exact: true }).click();
    await expect(page).toHaveURL(/\/crawls$/);
    await expect(page.locator(".curatedFeaturedCard .curatedMeta").first()).toContainText(
      /(?:approx\. \d+(?:\.\d+)? km|about \d+ min \(straight-line estimate\))/,
    );
    await capturePage(page, { path: info.outputPath(`crawls-${width}.png`), fullPage: true });
    await page.goto("/routes/victorian-soho");
    await expect(page.getByRole("link", { name: "Plan the Victorian Soho crawl on the map" })).toHaveAttribute("href", /mode=build&pubs=venue-/);
    await page.getByRole("button", { name: "Print it again" }).scrollIntoViewIfNeeded();
    await page.evaluate(() => document.fonts.ready);
    await expect(page.locator(".pintLine__label")).toHaveCount(5);
    await capturePage(page, { path: info.outputPath(`soho-${width}.png`), fullPage: true });
    await page.goto("/area/victoria");
    await expect(page.locator(".drinkBrandDirectory__from")).not.toContainText(/Source read \d{1,2} \w+ \d{4}/);
    await capturePage(page, { path: info.outputPath(`victoria-${width}.png`), fullPage: true });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  });
}
