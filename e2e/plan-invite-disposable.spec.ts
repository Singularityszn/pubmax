import type { Page } from "@playwright/test";

import { expect, test } from "./helpers/ownClientIp";
import { chooseDescribeFirstStopCount, describeFirstQuery, describeFirstSubmit } from "./helpers/planDescribeFirst";
import { completeRealPlanHostOnboarding, seedRealPlanHost } from "./helpers/realPlanAuth";

// The invite loop against the real server and a real database: two real
// accounts, the host's member cookie and the guest's seat. It runs only on the
// disposable Plan auth runner (scripts/e2e/run-disposable-plan-auth.mjs),
// because a reply needs an account GoTrue verifies.

function futureLondonFirstPint(): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hour12: false,
  }).formatToParts(new Date(Date.now() + 2 * 60 * 60 * 1000));
  const part = (type: string) => parts.find((candidate) => candidate.type === type)?.value ?? "00";
  return `${part("year")}-${part("month")}-${part("day")}T${part("hour")}:${part("minute")}`;
}

async function lockInAPlan(page: Page): Promise<string> {
  await page.goto("/plan");
  await chooseDescribeFirstStopCount(page, 4);
  await describeFirstQuery(page).fill("Quiet in Clapham for 4, not pricey");
  await describeFirstSubmit(page).click();
  await expect(page.getByText("Route ready. Review the preview")).toBeVisible();
  await expect(async () => {
    await page.getByLabel("First pint").fill(futureLondonFirstPint());
    await expect(page.getByRole("button", { name: "Regenerate route" })).toBeVisible({ timeout: 5_000 });
  }).toPass();
  await page.getByRole("button", { name: "Regenerate route" }).click();
  await expect(page.getByText("Route refreshed. Review the preview")).toBeVisible();
  await page.getByRole("button", { name: "Lock it in" }).click();
  await expect(page).toHaveURL(/\/plan\/[0-9a-f-]{36}/);
  return page.url().replace(/#.*$/, "").split("/plan/")[1]!;
}

async function seat(page: Page, planId: string): Promise<{ active?: boolean; role?: string }> {
  return page.evaluate(async (id) => {
    const response = await fetch(`/api/plans/${id}/session`, { cache: "no-store" });
    return response.json() as Promise<{ active?: boolean; role?: string }>;
  }, planId);
}

async function reply(page: Page, status: "Going" | "Maybe"): Promise<void> {
  await page.getByRole("button", { name: status, exact: true }).click();
  await Promise.all([
    page.waitForResponse((response) => response.request().method() === "POST"
      && /\/api\/(?:invite\/[^/]+\/rsvp|plans\/[^/]+\/invite-rsvp)$/.test(new URL(response.url()).pathname)
      && response.ok()),
    page.getByRole("button", { name: "RSVP", exact: true }).click(),
  ]);
}

const accounts: Array<Awaited<ReturnType<typeof seedRealPlanHost>>> = [];
test.afterEach(async () => {
  for (const account of accounts.splice(0)) await account.cleanup();
});

test("invite loop: a guest account replies, leaves, is removed by the host and rejoins", async ({ page, browser, ownClientIp }, testInfo) => {
  accounts.push(await seedRealPlanHost(page));
  await completeRealPlanHostOnboarding(page);
  const planId = await lockInAPlan(page);
  const state = await page.evaluate(async (id) => (await fetch(`/api/plans/${id}`)).json() as Promise<{ inviteToken?: string | null }>, planId);
  expect(state.inviteToken).toBeTruthy();
  const token = state.inviteToken as string;

  const guestContext = await browser.newContext({
    ...testInfo.project.use,
    extraHTTPHeaders: { ...testInfo.project.use.extraHTTPHeaders, "x-real-ip": ownClientIp },
  });
  try {
    const guestPage = await guestContext.newPage();
    accounts.push(await seedRealPlanHost(guestPage));
    await completeRealPlanHostOnboarding(guestPage);
    await guestPage.goto(`/invite/${token}`);
    const replyingAs = guestPage.locator(".inviteRsvp__as");
    await expect(replyingAs).toHaveText(/^Replying as @/);
    const handle = (await replyingAs.textContent())!.replace("Replying as ", "");
    const guestRow = guestPage.locator(".inviteRsvp__guest", { hasText: handle });

    await reply(guestPage, "Going");
    await expect(guestRow.locator(".inviteRsvp__guestStatus")).toHaveText("Going");
    expect(await seat(guestPage, planId)).toMatchObject({ active: true, role: "guest" });

    await reply(guestPage, "Maybe");
    await expect(guestRow.locator(".inviteRsvp__guestStatus")).toHaveText("Maybe");
    expect((await seat(guestPage, planId)).active).toBe(false);

    await reply(guestPage, "Going");
    expect(await seat(guestPage, planId)).toMatchObject({ active: true, role: "guest" });
    await guestPage.reload();
    await expect(guestRow.locator(".inviteRsvp__guestStatus")).toHaveText("Going");

    // The guest's seat is on the real Plan: the plan page lists the account.
    await guestPage.getByRole("link", { name: "Open the plan", exact: true }).click();
    await expect(guestPage).toHaveURL(new RegExp(`/plan/${planId}`));
    await expect(guestPage.locator("#crew").getByText(handle, { exact: true })).toBeVisible();

    // The host removes the guest from the invite page, through the HttpOnly member cookie.
    await page.goto(`/invite/${token}`);
    await page.getByRole("button", { name: `Remove ${handle}` }).click();
    await expect(page.locator(".inviteRsvp__guest", { hasText: handle })).toHaveCount(0);
    await page.reload();
    await expect(page.locator(".inviteRsvp__guest", { hasText: handle })).toHaveCount(0);
    expect((await seat(guestPage, planId)).active).toBe(false);

    // The removed guest can answer again and takes a fresh seat.
    await guestPage.goto(`/invite/${token}`);
    await reply(guestPage, "Going");
    await expect(guestRow.locator(".inviteRsvp__guestStatus")).toHaveText("Going");
    expect(await seat(guestPage, planId)).toMatchObject({ active: true, role: "guest" });
  } finally {
    await guestContext.close();
  }
});
