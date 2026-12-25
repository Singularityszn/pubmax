import { expect, test } from "@playwright/test";

import { LANDING_MAP_HREF, LANDING_MAP_NAME } from "./helpers/landingHero";

test("the phone home page opens the unfiltered map", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?home=1");
  const door = page.getByRole("link", { name: LANDING_MAP_NAME });
  await expect(door).toHaveAttribute("href", LANDING_MAP_HREF);
  await door.click();
  await expect(page).toHaveURL(LANDING_MAP_HREF);
});
