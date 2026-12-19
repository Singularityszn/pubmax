import { expect, test, type Page } from "@playwright/test";

import { openOverviewFold } from "./helpers/overviewFolds";
import { installDeterministicMapBasemap } from "./helpers/mapNetworkFixtures";
import { installAuthDoubles } from "./helpers/authDoubles";

// Signed out, the venue sheet used to stack its prompts: the list picker stayed
// open under a "Saving..." button and a "Claim a handle" line. One prompt now
// owns the slot at a time.

const VENUE = "/map?sel=venue-eltcmh";

// "I'm here" lives in the Tonight fold and the list and night saves in Your
// record (lib/venueOverviewFolds.ts). Both open before a prompt is tapped.
async function openPromptFolds(page: Page): Promise<void> {
  await openOverviewFold(page, "tonight", 60_000);
  await openOverviewFold(page, "record", 60_000);
}

test.beforeEach(async ({ page }) => {
  await installDeterministicMapBasemap(page);
  await installAuthDoubles(page);
  await page.addInitScript(() => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
  });
});

test("opening a second prompt closes the first", async ({ page }) => {
  await page.goto(VENUE);
  await openPromptFolds(page);
  await page.getByRole("button", { name: /to a list/ }).click();
  await expect(page.getByRole("region", { name: "Save this venue to a list" })).toBeVisible();

  // The check-in tap does nothing until the auth state resolves, so retry it.
  await expect(async () => {
    await page.getByRole("button", { name: /Mark that you're at/ }).click();
    await expect(page.getByText("Claim a handle to check in.")).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 20_000 });
  await expect(page.getByRole("region", { name: "Save this venue to a list" })).toHaveCount(0);

  await page.getByRole("button", { name: /for a night/ }).click();
  await expect(page.getByText("Claim a handle to check in.")).toHaveCount(0);
});

test("the price door opens the composer without an account prompt", async ({ page }) => {
  await page.goto(VENUE);
  await openOverviewFold(page, "price", 60_000);
  await page.getByRole("button", { name: /Log what you paid at/i }).first().click();
  await expect(page.getByTestId("spill-price-step")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Sign in to add a price" })).toHaveCount(0);
});
