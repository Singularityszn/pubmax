import { expect, test, type Page } from "@playwright/test";
import { signInForPlanner } from "./helpers/authDoubles";

async function prepareBlankPlan(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.localStorage.removeItem("pubmax:plan-intake:v1");
    window.localStorage.removeItem("pubmax:nightPatch:v1");
    window.sessionStorage.removeItem("pubmax:plan-draft:v1");
  });
  await signInForPlanner(page);
}

test("a new phone plan offers a blank crawl before pub-list import", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await prepareBlankPlan(page);
  await page.goto("/plan");

  const start = page.getByRole("button", { name: "Build a crawl", exact: true });
  const importDoor = page.getByRole("button", { name: "Import pub list", exact: true });
  await expect(start).toBeInViewport();
  await expect(page.getByRole("textbox", { name: "Where, how many, what budget" })).toHaveCount(0);
  await start.click();
  await expect(page.getByRole("searchbox", { name: "Find a pub" })).toBeInViewport();
  await expect(page.getByRole("list", { name: "Stops, in walking order" })).toHaveCount(0);

  // Import sits behind the More door, a native disclosure that needs no hydration.
  await page.locator("details.planMore > summary").click();
  await expect(async () => {
    await importDoor.click();
    await expect(page.getByRole("dialog", { name: "Import a pub list" })).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 20_000 });
  await page.getByRole("button", { name: "Close Import a pub list", exact: true }).click();
  await expect(importDoor).toBeFocused();
});
