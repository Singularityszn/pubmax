import { expect, test } from "@playwright/test";

import { expectHydrated } from "./helpers/streamedPage";

// The area list shows the cheapest few pubs, so which pubs it lists follows the prices.

test("an unfinished night keeps its answers through a reload", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/plan");
  const row = (name: string) => page.getByRole("button", { name, exact: true });
  await expectHydrated(row("Choose a pub or area"));
  await row("Choose a pub or area").click();
  await row("Clapham").click();
  await row("How many people").click();
  await row("One more").click();
  await row("Done").click();
  await row("Set a budget").click();
  await row("£25").click();
  await row("Done").click();
  await page.locator("details.planMore > summary").click();
  const words = page.getByRole("textbox", { name: "Describe your night", exact: true });
  await words.fill("Quiet");
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem("pubmax:plan-draft:v2"))).toContain("Quiet");
  await page.reload();
  await expect(row("Start in Clapham")).toBeVisible();
  await expect(row("3 people")).toBeVisible();
  await expect(row("Up to £25 each")).toBeVisible();
  await page.locator("details.planMore > summary").click();
  await expect(words).toHaveValue("Quiet");
  await row("Find pubs").click();
  await expect(page.locator(".planStop__name")).toHaveCount(3);
});
