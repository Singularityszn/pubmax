import { expect, test } from "@playwright/test";

import { signInForPlanner } from "./helpers/authDoubles";
import { openPlanSuggestions } from "./helpers/planDescribeFirst";

test("a newer destination preserves the old wizard until the first edit", async ({ page }) => {
  await signInForPlanner(page);
  await page.goto("/plan?city=london");
  await openPlanSuggestions(page);
  await page.getByRole("button", { name: "Step by step" }).click();
  await page.getByRole("button", { name: "Clapham", exact: true }).click();
  const savedWizard = () => page.evaluate(() => localStorage.getItem("pubmax:plan-intake:v1"));
  await expect.poll(savedWizard).not.toBeNull();
  const original = await savedWizard();

  await page.goto("/plan?city=durham");
  await expect(page.getByText("Find pubs in Durham below. Areas are not available here yet.")).toBeVisible();
  await page.reload();
  await expect(page.getByText("Find pubs in Durham below. Areas are not available here yet.")).toBeVisible();
  expect(await savedWizard()).toBe(original);

  const title = page.getByRole("textbox", { name: "Name the crawl" });
  await title.fill("Durham night");
  const savedTitle = () => page.evaluate(() => {
    const raw = sessionStorage.getItem("pubmax:plan-draft:v2");
    return raw ? JSON.parse(raw).draft.title : null;
  });
  await expect.poll(savedTitle).toBe("Durham night");
  await title.fill("Durham evening");
  await expect.poll(savedTitle).toBe("Durham evening");
  await page.reload();
  await expect(page.getByRole("textbox", { name: "Name the crawl" })).toHaveValue("Durham evening");
  expect(await savedWizard()).not.toBe(original);
});
