import { expect, test, type Page } from "@playwright/test";

import { signInForPlanner } from "./helpers/authDoubles";
import { openPlanSuggestions, pickOwnPubs } from "./helpers/planDescribeFirst";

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
  await expect(page.getByText("Find pubs in Durham by name. Areas are not available here yet.")).toBeVisible();
  await page.reload();
  await expect(page.getByText("Find pubs in Durham by name. Areas are not available here yet.")).toBeVisible();
  expect(await savedWizard()).toBe(original);

  const title = page.getByRole("textbox", { name: "Name the plan" });
  await title.fill("Durham night");
  const savedTitle = () => page.evaluate(() => {
    const raw = sessionStorage.getItem("pubmax:plan-draft:v2");
    return raw ? JSON.parse(raw).draft.title : null;
  });
  await expect.poll(savedTitle).toBe("Durham night");
  await title.fill("Durham evening");
  await expect.poll(savedTitle).toBe("Durham evening");
  await page.reload();
  await expect(page.getByRole("textbox", { name: "Name the plan" })).toHaveValue("Durham evening");
  expect(await savedWizard()).not.toBe(original);
});

test("a selected city replaces the arrival destination before reload", async ({ page }) => {
  await signInForPlanner(page);
  await page.goto("/plan?to=manchester-city-centre&city=manchester&from=map#details");
  await pickOwnPubs(page);
  await openPlanSuggestions(page);
  await page.getByRole("button", { name: "Step by step" }).click();
  const clapham = page.getByRole("button", { name: "Clapham", exact: true });
  await clapham.click();
  await expect(clapham).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => new URL(page.url()).searchParams.get("city")).toBe("london");
  const selectedUrl = new URL(page.url());
  expect(selectedUrl.searchParams.has("to")).toBe(false);
  expect(selectedUrl.searchParams.get("from")).toBe("map");
  expect(selectedUrl.hash).toBe("#details");
  await expect.poll(() => page.evaluate(() => {
    const raw = localStorage.getItem("pubmax:plan-intake:v1");
    return raw ? JSON.parse(raw).draft.answers.area : null;
  })).toBe("clapham");
  await page.reload();
  await expect(page.getByRole("button", { name: "Clapham", exact: true })).toHaveAttribute("aria-pressed", "true");
});

// The area list shows the cheapest few pubs, so which pubs it lists follows the prices.
const addFirstListedPub = (page: Page) =>
  page.getByRole("listitem").getByRole("button", { name: /^Add / }).first().click();

test("the first edit keeps the new area's intake and route details", async ({ page }) => {
  await signInForPlanner(page);
  await page.goto("/plan?to=manchester-city-centre");
  await pickOwnPubs(page);
  await page.getByRole("textbox", { name: "Name the plan" }).fill("Manchester night");
  await expect.poll(() => page.evaluate(() => {
    const raw = sessionStorage.getItem("pubmax:plan-draft:v2");
    return raw ? JSON.parse(raw).draft.cityId : null;
  })).toBe("manchester");
  await page.goto("/plan?to=clapham");
  await pickOwnPubs(page);
  await addFirstListedPub(page);
  await expect.poll(() => page.evaluate(() => {
    const raw = localStorage.getItem("pubmax:plan-intake:v1");
    return raw ? JSON.parse(raw).draft.answers.area : null;
  })).toBe("clapham");
  await expect.poll(() => page.evaluate(() => {
    const raw = localStorage.getItem("pubmaxx:plan-route-draft:v1");
    return raw ? JSON.parse(raw).explicitNightContext?.nightArea : null;
  })).toBe("clapham");
});
