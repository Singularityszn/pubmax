import { expect, test } from "@playwright/test";
import { installAuthDoubles } from "./helpers/authDoubles";
import { COMMUNITY_SHEET_FIXTURE_VENUE_ID } from "./helpers/communitySheetFixture";
import { installDeterministicMapBasemap } from "./helpers/mapNetworkFixtures";

test("a signed-in drinker without a handle can enter a price before choosing one", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    localStorage.setItem("pubmax-tour-v1-done", "1");
    localStorage.setItem("pubmax_onboarding_dismissed", "1");
    sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
  });
  await installDeterministicMapBasemap(page);
  const auth = await installAuthDoubles(page);
  await page.goto("/");
  await auth.signedInAs("A");
  auth.setServerHandle(null);
  await page.goto(`/map?sel=${COMMUNITY_SHEET_FIXTURE_VENUE_ID}&log=1`);
  const composer = page.locator(".dropComposer");
  await composer.getByLabel("What did it cost?").fill("4.40");
  await expect(composer.getByRole("link", { name: "Choose a handle to post" })).toBeVisible();
});
