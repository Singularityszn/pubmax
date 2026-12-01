import { expect, test } from "@playwright/test";

import { installAuthDoubles, seedSignedIn, stubSocialAuthProviders } from "./helpers/authDoubles";

const WIDTHS = [390, 1280] as const;

test.beforeEach(async ({ page }) => {
  await stubSocialAuthProviders(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.localStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
  });
});

for (const width of WIDTHS) {
  test.describe(`at ${width}px`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 800 });
    });

    test("the wall lists Dog as a photo type, and its upload door offers Dog", async ({ page }) => {
      // Signed in through doubles, the real keyless routes refuse the fake
      // bearer (401/403 in the console), so this test holds page errors only,
      // as the signed-in tests in e2e/venue-photo-wall.spec.ts do.
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await installAuthDoubles(page);
      await seedSignedIn(page, "A");

      const response = await page.goto("/wall");
      expect(response?.status()).toBe(200);

      const types = page.getByRole("group", { name: "Photo type" });
      await expect(types.getByRole("button")).toHaveText(["All", "Pint", "London", "Pub", "Dog"]);

      // The door is painted once the session is known: retry the tap until
      // the composer's category list is up.
      const addPhoto = page.getByRole("button", { name: "Add a photo" }).first();
      const categories = page
        .locator(".venuePhotoComposer fieldset")
        .filter({ has: page.locator("legend", { hasText: /^Category$/ }) });
      const tryAgain = page.getByRole("button", { name: "Try again" });
      await expect(async () => {
        // KNOWN (reported, 30 Oct 2026): a cold signed-in load aborts the
        // wall's first read before it reaches the network, and the wall shows
        // its "could not read" line. Its own Try again is the reader's way
        // on, so the spec takes it too, rather than assert past it.
        if (await tryAgain.isVisible()) await tryAgain.click({ timeout: 1_000 });
        await addPhoto.click({ timeout: 1_000 });
        await expect(categories).toBeVisible({ timeout: 1_000 });
      }).toPass({ timeout: 20_000 });

      await expect(categories.getByRole("button")).toHaveText(["Pint", "London", "Pub", "Dog"]);
      const dog = categories.getByRole("button", { name: "Dog", exact: true });
      await dog.click();
      await expect(dog).toHaveAttribute("aria-pressed", "true");
      // A dog photo names its pub: the pub field drops "(optional)".
      await expect(page.locator(".venuePhotoComposer .venuePhotoComposerLegend", { hasText: /^Pub$/ })).toBeVisible();

      expect(errors).toEqual([]);
    });
  });
}
