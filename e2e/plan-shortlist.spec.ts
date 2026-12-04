import { expect, test } from "@playwright/test";
import { signInForPlanner } from "./helpers/authDoubles";

test("a signed-in organiser selects pubs for a shortlist", async ({ page }) => {
  await signInForPlanner(page);
  await page.goto("/pubs");
  await page.getByRole("link", { name: "Shortlist pubs" }).click();
  await page.getByLabel("Meet in").selectOption("piccadilly-soho");
  await page.getByLabel("Whole outing budget per person").fill("25");
  await expect(async () => {
    await page.getByRole("button", { name: "Find pubs" }).click();
    await expect(page.getByRole("group", { name: "Suggested pubs" })).toBeVisible();
  }).toPass();
  const choices = page.getByRole("group", { name: "Suggested pubs" }).getByRole("checkbox");
  await expect(choices).toHaveCount(6);
  await choices.nth(0).check();
  await choices.nth(1).check();

  let submitted: { shortlist?: { venueIds?: string[]; budgetLimitPence?: number } } | undefined;
  await page.route("**/api/plans", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    submitted = route.request().postDataJSON();
    await route.fulfill({ status: 503, json: { error: "Shortlist unavailable" } });
  });
  await page.getByRole("button", { name: "Create shortlist" }).click();
  await expect(page.getByText("Shortlist unavailable")).toBeVisible();
  expect(submitted?.shortlist?.venueIds).toHaveLength(2);
  expect(submitted?.shortlist?.budgetLimitPence).toBe(2500);
});
