import { expect, test } from "@playwright/test";

test("the historic index map link opens its named pub", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    localStorage.setItem("pubmax-tour-v1-done", "1");
    localStorage.setItem("pubmax_onboarding_dismissed", "1");
    localStorage.setItem("pubmaxx:analytics-consent:v1", "denied");
    sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
  });
  await page.goto("/historic");
  const story = page.getByRole("heading", { level: 2 }).first().getByRole("link");
  const name = await story.innerText();
  const mapLink = page.getByRole("link", { name: `See ${name} on the map`, exact: true });
  const href = await mapLink.getAttribute("href");
  expect(href).toMatch(/^\/map\?sel=venue-/);
  await mapLink.click();
  await expect(page).toHaveURL(new URL(href!, page.url()).toString());
  await expect(page.getByRole("dialog", { name, exact: true })).toBeVisible();
  await expect(page.getByRole("dialog", { name, exact: true }).getByRole("heading", { name, exact: true })).toBeVisible();
});
