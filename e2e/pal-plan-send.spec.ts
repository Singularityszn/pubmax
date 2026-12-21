import { type Page } from "@playwright/test";

import { setFirstPintIn } from "./helpers/planFirstPint";
import { expect, test } from "./helpers/realPlanHost";
import { expectHydrated } from "./helpers/streamedPage";

// Pal Plan send: Pub Pal crawl ask lands in Plan, auto-generates, locks, shares one link.

const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 800 };

async function dismissOnboarding(page: Page) {
  await page.addInitScript(() => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.localStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.localStorage.setItem("pubmax:identityNudge:dismissedAt:v1", String(Date.now()));
  });
}

async function palToLockedPlan(page: Page) {
  await page.goto("/pal/chat");
  const ask = "Plan a crawl in Soho for 4";
  await page.getByRole("textbox", { name: /Where, how many, what budget/i }).fill(ask);
  const send = page.getByRole("button", { name: "Ask", exact: true });
  await expectHydrated(send);
  await send.click();
  await expect(page.locator(".palChatRow--user")).toHaveText(ask);
  await expect(page.locator(".palChatBubble--pending")).toHaveCount(0, {
    timeout: 20_000,
  });
  const answer = page.locator(".palChatRow--pal").last();
  await answer.getByRole("link", { name: "Open in Plan" }).click();
  await expect(page).toHaveURL(/\/plan\?/);
  await expect(page.getByText("Route ready. Review the preview")).toBeVisible({
    timeout: 30_000,
  });
  await setFirstPintIn(page, 3 * 60);
  await page.getByRole("button", { name: "Regenerate route" }).click();
  await expect(page.getByText("Route refreshed. Review the preview")).toBeVisible();
  await expect(page.getByRole("button", { name: "Lock it in" })).toBeEnabled();
  await page.getByRole("button", { name: "Lock it in" }).click();
  await expect(page).toHaveURL(/\/plan\/[0-9a-f-]{36}/);
}

// This journey's first pint is three hours out, so the night is already on
// when Lock lands the host on the share step. Night mode waits behind its
// entry there on every width, because nobody is invited yet.
async function expectInviteBeforeNightMode(page: Page) {
  await expect(page.getByRole("region", { name: "Night mode" })).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Night mode" })).toHaveCount(0);
}

for (const [label, viewport] of [
  ["phone 390px", PHONE],
  ["desktop", DESKTOP],
] as const) {
  test(`${label}: Pal crawl ask auto-plans and shares one invite link`, { tag: "@disposable-plan-auth" }, async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.setViewportSize(viewport);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await dismissOnboarding(page);
    await palToLockedPlan(page);
    await expectInviteBeforeNightMode(page);
    await expect(page.getByRole("link", { name: "Send on WhatsApp" })).toBeVisible();
    const copyButton = page.getByRole("button", { name: "Copy invite link" });
    await expect(copyButton).toBeVisible();
    await expectHydrated(copyButton);
    await copyButton.click();
    await expect(page.locator(".planHostInviteLink__status")).toHaveText("Invite link copied.");
  });
}
