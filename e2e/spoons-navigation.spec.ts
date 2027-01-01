import { expect, test } from "@playwright/test";

test("More opens Spoons before scripts arrive and stays open through hydration", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const scripts = Promise.withResolvers<void>();
  await page.route("**/_next/static/**", async (route) => {
    if (route.request().resourceType() === "script") await scripts.promise;
    await route.continue();
  });
  const trigger = page.getByRole("button", { name: "More pages" });
  const menu = page.getByRole("menu", { name: "More pages" });
  const spoons = menu.getByRole("menuitem", { name: /^Wetherspoons/ });
  try {
    await page.goto("/tonight", { waitUntil: "commit" });
    await expect(trigger).toBeEnabled();
    await trigger.click();
    await expect(spoons).toBeVisible();
    await expect(spoons).toHaveAttribute("href", "/spoons-value");
    await spoons.focus();
  } finally {
    scripts.resolve();
  }
  await expect(menu.getByRole("menuitem", { name: /^Search/ })).toBeEnabled();
  await expect(spoons).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(trigger).toBeFocused();
});
