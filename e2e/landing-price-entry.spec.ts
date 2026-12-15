import { expect, test } from "@playwright/test";

// From 768px the desktop pour hero replaces the phone hero. Its door carries the
// pint budget to the map, so its name ends in an arrow and its link has `max=`.
for (const { width, name, href } of [
  { width: 390, name: "Open the map", href: /^\/map$/ },
  { width: 1280, name: "Open the map →", href: /^\/map\?max=\d+\.\d{2}$/ },
]) {
  test(`home opens the map at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/?home=1");
    const door = page.getByRole("link", { name, exact: true });
    await expect(door).toHaveAttribute("href", href);
    await expect(async () => {
      await door.click();
      await expect(page).toHaveURL(/\/map(\?|$)/, { timeout: 1_000 });
    }).toPass({ timeout: 30_000 });
  });
}
