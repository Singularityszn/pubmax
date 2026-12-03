import { expect, test } from "@playwright/test";

import { installAuthDoubles, seedSignedIn } from "./helpers/authDoubles";

const PHONE_VIEWPORT = { width: 390, height: 844 };

test("Today keeps Plan and Near below the initial phone viewport", async ({ page }) => {
  await page.setViewportSize(PHONE_VIEWPORT);
  // Vibes needs a claimed account.
  await installAuthDoubles(page);
  await seedSignedIn(page, "A");
  await page.goto("/today");
  await page.locator('[data-testid="today-screen"]:visible').waitFor();

  for (const label of ["Find pubs near you", "Plan a pub crawl"]) {
    const link = page.getByRole("link", { name: label, exact: true });
    const box = await link.boundingBox();

    expect(box, `${label} has a rendered box`).not.toBeNull();
    expect(box!.y, `${label} starts below the initial phone viewport`).toBeGreaterThanOrEqual(
      PHONE_VIEWPORT.height,
    );
  }
});
