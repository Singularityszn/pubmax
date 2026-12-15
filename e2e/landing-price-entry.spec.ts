import { expect, test } from "@playwright/test";

import { LANDING_MAP_HREF, LANDING_MAP_NAME } from "./helpers/landingHero";
import { expectHydrated } from "./helpers/streamedPage";

test("the phone home page opens the unfiltered map", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?home=1");
  const door = page.getByRole("link", { name: LANDING_MAP_NAME });
  await expect(door).toHaveAttribute("href", LANDING_MAP_HREF);
  await door.click();
  await expect(page).toHaveURL(LANDING_MAP_HREF);
});

test("the desktop home page opens the map with the chosen pint budget", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 844 });
  await page.goto("/?home=1");
  const budget = page.getByRole("spinbutton", { name: "Drink budget in pounds" });
  const door = page.getByRole("link", { name: /^Open the map(?: →)?$/ });
  await expectHydrated(budget);
  await expect(door).toHaveAttribute("href", "/map?max=5.00");
  await budget.fill("4.50");
  await budget.press("Enter");
  await expect(door).toHaveAttribute("href", "/map?max=4.50");
  await door.click();
  await expect(page).toHaveURL((url) => url.pathname === "/map" && Number(url.searchParams.get("max")) === 4.5);
  const cap = page.getByRole("button", { name: "Clear Pints · £4.50 max filter", exact: true });
  await expect(cap).toBeVisible();
  await expect(cap).toHaveAttribute("aria-pressed", "true");
});
