import type { Page } from "@playwright/test";

import { expect, test } from "./helpers/ownClientIp";

import { completeRealPlanHostOnboarding, planReadHeaders, seedRealPlanHost } from "./helpers/realPlanAuth";
import { setFirstPintIn } from "./helpers/planFirstPint";
import { chooseDescribeFirstStopCount } from "./helpers/planDescribeFirst";

// The host rotates a real invite with a verified local account and member cookie.
//
//   M04 (core-loop battle test, 5 Sep 2026) "New link" rotated the token and
//       said so, while the Send on WhatsApp href beside it still carried the old
//       one. The old token is refused, so a host who shared straight away sent a
//       dead link.

const accounts: Array<Awaited<ReturnType<typeof seedRealPlanHost>>> = [];
test.afterEach(async () => {
  for (const account of accounts.splice(0)) await account.cleanup();
});

const HOST_ACTION_BUDGET_MS = 20_000;

/** The composer needs React attached before a tap counts. */
async function openHydratedPlanComposer(page: Page): Promise<void> {
  await page.goto("/plan");
  await chooseDescribeFirstStopCount(page, 4, HOST_ACTION_BUDGET_MS);
}

function inviteTokenFromHref(href: string | null): string | null {
  if (!href) return null;
  return decodeURIComponent(href).match(/(?:\/invite\/|invite=)([0-9a-f]{32})(?:[^0-9a-f]|$)/)?.[1] ?? null;
}

async function describeAPlan(page: Page): Promise<void> {
  await openHydratedPlanComposer(page);
  await page
    .getByRole("textbox", { name: "Where, how many, what budget" })
    .fill("Quiet in Clapham for 4, not pricey");
  await page.getByRole("button", { name: "Plan it" }).click();
  await expect(page.getByText("Route ready.")).toBeVisible();
}

test("M04: rotating the invite link re-points the WhatsApp share href", { tag: "@disposable-plan-auth" }, async ({ page }) => {
  const host = await seedRealPlanHost(page);
  accounts.push(host);
  const handle = await completeRealPlanHostOnboarding(page);
  await page.addInitScript(() => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.localStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.localStorage.setItem("pubmax:identityNudge:dismissedAt:v1", String(Date.now()));
  });
  await describeAPlan(page);
  await expect(page.getByText(`Invite from @${handle}`, { exact: true })).toBeVisible();
  await setFirstPintIn(page, 3 * 60);
  await page.getByRole("button", { name: "Regenerate route" }).click();
  await expect(page.getByText("Route refreshed.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Save plan" })).toBeEnabled();
  await page.getByRole("button", { name: "Save plan" }).click();
  await expect(page).toHaveURL(/\/plan\/[0-9a-f-]{36}/);

  const share = page.getByRole("link", { name: "Send on WhatsApp" });
  await expect(share).toBeVisible({ timeout: HOST_ACTION_BUDGET_MS });
  const before = inviteTokenFromHref(await share.getAttribute("href"));
  expect(before, "the share href carries an invite token before rotating").toBeTruthy();

  await expect(page.getByRole("button", { name: "New link" })).toBeHidden();
  await page.getByRole("button", { name: "More options", exact: true }).click();
  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: "New link" }).click();
  await expect(page.locator(".planHostInviteLink__status")).toHaveText(
    "New link ready. The old one no longer works.",
    { timeout: HOST_ACTION_BUDGET_MS },
  );

  // The share href is the thing a host actually taps, and it must be the live
  // token with no reload in between.
  await expect
    .poll(async () => inviteTokenFromHref(await share.getAttribute("href")), {
      timeout: HOST_ACTION_BUDGET_MS,
    })
    .not.toBe(before);

  const planId = page.url().replace(/#.*$/, "").split("/plan/")[1]!;
  const live = await page.evaluate(async ({ id, headers }) => {
    const response = await fetch(`/api/plans/${id}`, { cache: "no-store", headers });
    return (await response.json()) as { inviteToken?: string | null };
  }, { id: planId, headers: planReadHeaders(host.accessToken) });
  expect(inviteTokenFromHref(await share.getAttribute("href"))).toBe(live.inviteToken);
});
