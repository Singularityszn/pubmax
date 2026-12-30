import { expect, test, type Page } from "@playwright/test";

import { signInForPlanner } from "./helpers/authDoubles";
import { describeFirstQuery, openPlanSuggestions, openDescribeFirstOptions } from "./helpers/planDescribeFirst";

// #1402 seated /plan's opening question on the Screen primitive, which
// renders the head this asserts. The old "What’s the plan?" h2 went with it.

async function continueIntake(page: Page): Promise<void> {
  const continueButton = page.getByRole("button", { name: "Continue" });
  await expect(continueButton).toBeEnabled();
  await continueButton.click();
}

async function openWizard(page: Page): Promise<void> {
  await openPlanSuggestions(page);
  await page.getByRole("button", { name: "Step by step" }).click();
}

async function chooseEveningWithoutArea(page: Page): Promise<void> {
  await openWizard(page);
  // Choosing an area would tie these clock checks to this week's verified opening hours.
  await page.getByRole("button", { name: "Skip for now" }).click();
  await page.getByRole("button", { name: /Evening/ }).click();
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    if (window.sessionStorage.getItem("pubmax:test-preserve-intake") === "1") return;
    window.localStorage.removeItem("pubmax:plan-intake:v1");
    window.localStorage.removeItem("pubmax:nightPatch:v1");
    window.sessionStorage.removeItem("pubmax:plan-draft:v1");
  });
  await signInForPlanner(page);
});

test("a suggestion chip generates a real priced route end to end, keyless", async ({ page }) => {
  await page.goto("/plan");

  await openDescribeFirstOptions(page);
  await page
    .getByRole("button", { name: "Quiet in Clapham for 4, not pricey", exact: true })
    .click();

  await expect(
    page.getByText("3 stops planned."),
  ).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("This route needs a refresh")).toHaveCount(0);
  await expect(page.locator(".planComposer__error")).toHaveCount(0);
});

test("location is opt-in and selects the nearest patch without advancing", async ({ page, context }) => {
  // Geolocation permission is granted only after the wizard opens, not before
  // goto. PlanComposer runs its own silent area-detect effect on mount
  // (independent of the wizard); granting permission too early lets that
  // effect win the race and silently answer "area" before this test's own
  // "Use my location" click, which is what this test means to exercise.
  await page.goto("/plan");
  await openWizard(page);
  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation({ latitude: 51.527, longitude: -0.08 });

  const locate = page.getByRole("button", { name: "Use my location" });
  await expect(locate).toBeVisible();
  await page.getByRole("button", { name: "Clapham" }).click();
  await expect(page.getByRole("button", { name: "Shoreditch" })).toHaveAttribute("aria-pressed", "false");

  await locate.click();
  await expect(page.locator(".planIntake__locationStatus")).toContainText(
    "Shoreditch is your nearest supported area",
  );
  await expect(page.getByRole("button", { name: "Shoreditch" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("heading", { name: "Where should the night happen?" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Continue" })).toBeEnabled();
  await expect.poll(() => page.evaluate(() => window.localStorage.getItem("pubmax:nightPatch:v1")))
    .toBe(JSON.stringify({ kind: "patch", id: "shoreditch" }));
});

async function generateEveningPreview(page: Page): Promise<void> {
  await page.clock.setFixedTime(new Date("2026-07-20T17:00:00.000Z"));
  const proof = Buffer.from(JSON.stringify({ expiresAt: Date.parse("2026-07-20T19:00:00.000Z") })).toString("base64url");
  await page.route("**/api/plans/generate", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        grounded: true,
        operationKey: "evening-preview",
        groundingProof: `${proof}.fixture`,
        inferredContext: {
          nightArea: "clapham",
          daypart: "evening",
          partyType: "friends",
          groupSize: 4,
          stopCount: 3,
          budget: "standard",
          budgetLimitPence: null,
          zeroProof: false,
          drinkCategory: null,
          wetherspoonsPreferred: false,
          atmosphere: [],
          foodNeeds: [],
          accessibility: [],
          transportConstraints: [],
        },
        routeRevision: 1,
        stops: [
          { venueId: "venue-yhodj6", venueName: "The Alexandra" },
          { venueId: "venue-11e0hkh", venueName: "The Belle Vue" },
          { venueId: "venue-e7wfn7", venueName: "The Coach & Horses" },
        ],
        alternatives: [],
      }),
    });
  });

  await page.goto("/plan");
  await chooseEveningWithoutArea(page);
  await continueIntake(page);
  await page.getByRole("button", { name: "Describe instead" }).click();
  await describeFirstQuery(page).fill("Three pubs in Clapham");
  await page.getByRole("button", { name: "Make a plan" }).click();
  await expect(page.getByText("3 stops planned.")).toBeVisible();
  await expect(page.locator(".planComposer__error")).toHaveCount(0);
}

test("editing the exact start marks a generated preview stale", async ({ page }) => {
  await generateEveningPreview(page);
  const firstPint = page.getByLabel("First pint");
  await firstPint.fill("2026-07-22T20:00");
  await expect(page.getByText("This route needs a refresh")).toBeVisible();
  await expect(page.locator("#plan-route-status")).toContainText("exact start time changed");
});

test("submission revalidates that the exact start is still in the future", async ({ page }) => {
  let createRequests = 0;
  page.on("request", (request) => {
    if (request.method() === "POST" && new URL(request.url()).pathname === "/api/plans") {
      createRequests += 1;
    }
  });
  await generateEveningPreview(page);
  await page.clock.setFixedTime(new Date("2026-07-20T18:00:00.000Z"));
  // Any redraw after the clock moves sets aria-disabled, and a press must still say why.
  await page.getByRole("button", { name: "Lock it in" }).click({ force: true });
  await expect(page.locator(".planComposer__error")).toContainText("valid future London start time");
  expect(createRequests).toBe(0);
});
