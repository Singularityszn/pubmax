import { expect, test } from "@playwright/test";
import { installAuthDoubles, seedSignedIn } from "./helpers/authDoubles";
import { installDeterministicMapBasemap } from "./helpers/mapNetworkFixtures";

test.use({ serviceWorkers: "block", actionTimeout: 10_000 });

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => {
    localStorage.setItem("pubmax-tour-v1-done", "1");
    localStorage.setItem("pubmax_onboarding_dismissed", "1");
    localStorage.setItem("pubmax:map-first-visit-arrival:v1", "dismissed");
    localStorage.setItem("pubmaxx:analytics-consent:v1", "denied");
    sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
    sessionStorage.setItem("pubmax:citySuggestDismiss:v1", "1");
  });
  await installDeterministicMapBasemap(page);
});

test("1440px canonical Bristol contribution resets an empty query into a cocktail form", async ({ page }, testInfo) => {
  await installAuthDoubles(page);
  await seedSignedIn(page, "A");
  await page.goto("/map/bristol?drink=cocktail&q=zzzznonexistentpub&contribute=price");
  await expect(page.getByText("Pick a pub to log a price", { exact: true })).toBeVisible({ timeout: 45_000 });
  await page.screenshot({ path: testInfo.outputPath("desktop-picker.png") });
  await page.getByRole("button", { name: "Show all pubs", exact: true }).click();
  await expect(page.locator(".logIntentNearbyBtn").first()).toContainText("Cocktail price unknown");
  const nearbyCocktail = page.locator(".logIntentNearbyBtn").first();
  // A picker re-sort between press and release drops the tap, so only a
  // dropped tap is retried.
  await expect(async () => {
    if (await nearbyCocktail.isVisible()) await nearbyCocktail.click({ timeout: 2_000 });
    await expect(page.getByRole("textbox", { name: /Price of a cocktail at/ })).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
  expect(new URL(page.url()).pathname).toBe("/map/bristol");
  expect(new URL(page.url()).searchParams.get("drink")).toBe("cocktail");
  await page.screenshot({ path: testInfo.outputPath("desktop-cocktail-form.png") });
});
