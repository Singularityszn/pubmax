import { expect, test, type Page } from "@playwright/test";

import { chooseDescribeFirstStopCount } from "./helpers/planDescribeFirst";
import { signInForPlanner } from "./helpers/authDoubles";

/**
 * F09 / J09: a single-destination outing and a two-stop outing must have an
 * obvious path. Before this landed the picker offered 3 to 6 alone, and the
 * generator refused a stopCount of 1 or 2 as a malformed Night Context.
 */
const VIEWPORT = { width: 390, height: 844 };

async function clearPlannerDrafts(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.localStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.localStorage.removeItem("pubmaxx:plan-route-draft:v1");
    window.localStorage.removeItem("pubmax:plan-intake:v1");
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.sessionStorage.removeItem("pubmaxx:plan-draft:v1");
  });
  await signInForPlanner(page);
}

async function chooseStopCount(page: Page, stopCount: number): Promise<void> {
  await chooseDescribeFirstStopCount(page, stopCount);
}

for (const stopCount of [1, 2] as const) {
  test(`describe-first builds a real ${stopCount}-stop outing at 390px`, async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    await page.setViewportSize(VIEWPORT);
    await clearPlannerDrafts(page);

    const landing = await page.goto("/plan");
    expect(landing?.status()).toBe(200);

    const input = page.locator("#plan-describe-first-query");
    await expect(input).toBeVisible();
    await input.fill("quiet in Clapham, not pricey");
    await chooseStopCount(page, stopCount);

    const generation = page.waitForResponse((response) => (
      response.request().method() === "POST"
      && response.url().endsWith("/api/plans/generate")
    ));
    await page.getByRole("button", { name: "Plan it", exact: true }).click();
    const generated = await (await generation).json() as {
      stops?: Array<{ venueId?: string }>;
      inferredContext?: { stopCount?: number };
    };
    expect(generated.inferredContext?.stopCount).toBe(stopCount);
    const venueIds = (generated.stops ?? []).map((stop) => stop.venueId);
    expect(venueIds).toHaveLength(stopCount);
    expect(new Set(venueIds).size).toBe(stopCount);

    await expect(page.locator(".planComposer__stop")).toHaveCount(stopCount, { timeout: 150_000 });
    // One pub is a meetup; two is still a crawl, because there is a walk.
    // The legend carries the preview label too, so match its opening words.
    await expect(page.locator(".planComposer__stops > legend"))
      .toHaveText(stopCount === 1 ? /^The meetup\b/ : /^The crawl\b/);

    await page.screenshot({
      path: testInfo.outputPath(`plan-${stopCount}-stop-390.png`),
      fullPage: true,
    });
  });
}
