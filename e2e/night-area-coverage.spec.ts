import { expect, type Page, test } from "@playwright/test";

import { openPlanSuggestions } from "./helpers/planDescribeFirst";
import { signInForPlanner } from "./helpers/authDoubles";
/**
 * A fresh /plan starts with a choice between manual planning and suggestions.
 * These tests open suggestions, then use the wizard's "Describe instead" skip
 * to reach the full composer without generating a route.
 * The suggestion field's visibility alone does not prove that composerVisible is true.
 */
async function openComposer(page: Page): Promise<void> {
  await openPlanSuggestions(page);
  await page.getByRole("button", { name: "Step by step" }).click();
  await page.getByRole("button", { name: "Describe instead" }).click();
  await expect(page.getByLabel("Where, how many, what budget")).toBeVisible();
}

test("mobile planner announces concierge progress while it finds a route", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.localStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
  });
  await signInForPlanner(page);
  let releaseGenerate: () => void = () => {};
  const generatePaused = new Promise<void>((resolve) => {
    releaseGenerate = resolve;
  });
  await page.route("**/api/plans/generate", async (route) => {
    await generatePaused;
    await route.fulfill({
      status: 503,
      contentType: "application/json",
      body: JSON.stringify({ error: "The planner is unavailable right now. Try again in a moment." }),
    });
  });

  const response = await page.goto("/plan");
  expect(response?.status()).toBe(200);
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await openComposer(page);

  const concierge = page.locator(".planComposer__concierge");
  const description = page.getByLabel("Where, how many, what budget");
  await description.fill("A calm, affordable night near Clapham");
  await expect(description).toHaveValue("A calm, affordable night near Clapham");
  const submit = page.getByRole("button", { name: "Make a plan" });
  await expect(submit).toBeEnabled();
  await submit.click();

  await expect(concierge).toHaveAttribute("aria-busy", "true");
  await expect(page.getByRole("button", { name: "Planning…" })).toBeDisabled();
  await expect(page.locator("#plan-concierge-status")).toContainText(
    "picking stops we can back up",
  );
  releaseGenerate();
  await expect(page.locator(".planComposer__error")).toContainText("The planner is unavailable right now.");
  await expect(concierge).toHaveAttribute("aria-busy", "false");
});

test("mobile planner keeps the inferred Night Area context editable", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.localStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
  });
  await signInForPlanner(page);
  await page.route("**/api/plans/generate", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        inferredContext: {
          nightArea: "clapham",
          daypart: "evening",
          partyType: "friends",
          groupSize: 4,
          budget: "value",
          atmosphere: [],
          foodNeeds: [],
          accessibility: [],
          transportConstraints: [],
        },
        stops: [
          { venueId: "venue-1", venueName: "First Pub" },
          { venueId: "venue-2", venueName: "Second Pub" },
          { venueId: "venue-3", venueName: "Third Pub" },
        ],
      }),
    });
  });

  const response = await page.goto("/plan");
  expect(response?.status()).toBe(200);
  await openComposer(page);
  await page.getByLabel("Where, how many, what budget").fill("A calm night in Clapham for four");
  await page.getByRole("button", { name: "Make a plan" }).click();

  // The route comes first; the inferred context is one tap away, in the sheet.
  await page.getByRole("button", { name: "Tune details" }).click();
  await expect(page.getByRole("combobox", { name: "Area" })).toHaveValue("clapham");
  const time = page.getByRole("combobox", { name: "Time" });
  await expect(time).toHaveValue("evening");
  await page.getByRole("combobox", { name: "Area" }).selectOption("victoria");
  // Unlike Late night, Daytime does not depend on local hours coverage.
  await time.selectOption("daytime");
  await page.getByRole("combobox", { name: "Group" }).selectOption("work");
  await page.getByRole("spinbutton", { name: "People" }).fill("6");
  await page.getByRole("combobox", { name: "Budget" }).selectOption("treat");

  await expect(page.getByRole("combobox", { name: "Area" })).toHaveValue("victoria");
  await expect(time).toHaveValue("daytime");
  await expect(page.getByRole("combobox", { name: "Group" })).toHaveValue("work");
  await expect(page.getByRole("spinbutton", { name: "People" })).toHaveValue("6");
  await expect(page.getByRole("combobox", { name: "Budget" })).toHaveValue("treat");
});
