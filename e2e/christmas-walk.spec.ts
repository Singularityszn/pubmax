import { expect, test } from "@playwright/test";

test("a shared Christmas walk is usable while the map scripts are unavailable", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route(/\/_next\/static\/.*\.js(?:\?|$)/, (route) => route.abort());
  await page.goto("/map?mode=build&crawl=london-christmas-walk&style=balanced", { waitUntil: "commit" });
  const preview = page.getByRole("region", { name: "Walk preview" });
  await expect(preview.getByRole("img", { name: "London Christmas walk, 13 numbered stops" })).toBeVisible();
  await expect(preview.getByRole("link", { name: "Directions to Covent Garden" })).toBeVisible();
  await preview.getByText("All 13 stops", { exact: true }).click();
  await expect(preview.getByRole("list").getByRole("listitem")).toHaveCount(13);
});
