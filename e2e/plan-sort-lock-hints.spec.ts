import type { Page } from "@playwright/test";
import { expect, test } from "./helpers/ownClientIp";

import { chooseDescribeFirstStopCount } from "./helpers/planDescribeFirst";
import { signInForPlanner } from "./helpers/authDoubles";

const HOST_ACTION_BUDGET_MS = 20_000;

async function openHydratedPlan(page: Page): Promise<void> {
  await signInForPlanner(page);
  await page.goto("/plan");
  await chooseDescribeFirstStopCount(page, 4, HOST_ACTION_BUDGET_MS);
}

for (const viewport of [
  { width: 390, height: 844 },
  { width: 1440, height: 900 },
]) {
  test(`Plan it and Lock it in say what they need at ${viewport.width}px`, async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize(viewport);
    await openHydratedPlan(page);

    // The page leads with a priced route, so Plan it on an empty field has
    // words to plan and asks for none (#3035). __tests__/planOneTap.test.tsx
    // holds the hint a page with no route still gives.
    await expect(page.locator(".planStarter")).toContainText("a head");
    const query = page.getByRole("textbox", { name: "Where, how many, what budget" });
    await query.fill("Quiet in Clapham for 4, not pricey");
    await page.getByRole("button", { name: "Plan it", exact: true }).click();
    await expect(page.getByText("Route ready.")).toBeVisible({
      timeout: HOST_ACTION_BUDGET_MS,
    });

    await expect(page.getByText("Shown on the invite as @karan")).toBeVisible();
    await expect(page.getByLabel("Your name")).toHaveCount(0);
    const lock = page.getByRole("button", { name: "Lock it in" });
    await expect(lock).toBeEnabled();
    await expect(lock).not.toHaveAttribute("aria-disabled", "true");
  });
}
