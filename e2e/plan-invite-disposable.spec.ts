import type { Page } from "@playwright/test";

import { expect, test } from "./helpers/ownClientIp";
import { setFirstPintIn } from "./helpers/planFirstPint";
import { chooseDescribeFirstStopCount, describeFirstQuery, describeFirstSubmit } from "./helpers/planDescribeFirst";
import { completeRealPlanHostOnboarding, planReadHeaders, seedRealPlanHost, trackRealPlanSessionPersistence } from "./helpers/realPlanAuth";
import { storeThemeChoice } from "./helpers/themeClock";

// The invite loop against the real server and a real database: two real
// accounts, the host's member cookie and the guest's seat. It runs only on the
// disposable Plan auth runner (scripts/e2e/run-disposable-plan-auth.mjs),
// because a reply needs an account GoTrue verifies.

async function lockInAPlan(page: Page): Promise<string> {
  await page.goto("/plan");
  await chooseDescribeFirstStopCount(page, 4);
  await describeFirstQuery(page).fill("Quiet in Clapham for 4, not pricey");
  await describeFirstSubmit(page).click();
  await expect(page.getByText("Route ready. Review the preview")).toBeVisible();
  await setFirstPintIn(page, 2 * 60);
  await page.getByRole("button", { name: "Regenerate route" }).click();
  await expect(page.getByText("Route refreshed. Review the preview")).toBeVisible();
  await page.getByRole("button", { name: "Lock it in" }).click();
  await expect(page).toHaveURL(/\/plan\/[0-9a-f-]{36}/);
  return page.url().replace(/#.*$/, "").split("/plan/")[1]!;
}

async function seat(page: Page, planId: string, accessToken: string): Promise<{ active?: boolean; role?: string }> {
  return page.evaluate(async ({ id, headers }) => {
    const response = await fetch(`/api/plans/${id}/session`, { cache: "no-store", headers });
    return response.json() as Promise<{ active?: boolean; role?: string }>;
  }, { id: planId, headers: planReadHeaders(accessToken) });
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

for (const consent of ["granted", "denied"] as const) {
  test(`invite loop: keep the previous crew off the clipboard with consent ${consent}`, async ({ page, context }, info) => {
    const settled = trackRealPlanSessionPersistence(page);
    const host = await seedRealPlanHost(page);
    accounts.push(host);
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await storeThemeChoice(page, "light");
    await page.addInitScript((choice) => {
      localStorage.setItem("pubmaxx:analytics-consent:v1", choice);
      Object.defineProperty(navigator, "share", { configurable: true, value: undefined });
      window.open = () => null;
    }, consent);
    const events: Array<Record<string, unknown>> = [];
    await page.route("**/ingest/**", route => route.fulfill({ status: 200, body: "{}" }));
    await page.route("**/api/events", async route => {
      events.push(route.request().postDataJSON());
      await route.fulfill({ status: 200, body: "{}" });
    });
    await completeRealPlanHostOnboarding(page);
    await settled();
    await page.evaluate(ownerId => {
      localStorage.setItem("pubmax-last-crew-v1", JSON.stringify({
        names: ["Test Ada", "Test Ravi"], ownerId, savedAt: new Date().toISOString(), sourcePlanId: "previous-plan",
      }));
    }, host.userId);
    const id = await lockInAPlan(page);
    await expect(page.locator(".lastCrewInvite")).toContainText("Test Ada, Test Ravi");
    const token = await page.evaluate(async ({ id, headers }) => (await (await fetch(`/api/plans/${id}`, { headers })).json()).inviteToken, { id, headers: planReadHeaders(host.accessToken) });
    expect(token).toMatch(/^[a-f0-9]{32}$/);
    await page.getByRole("button", { name: "Invite the usual lot", exact: true }).click();
    await expect(page.locator(".lastCrewInvite__status")).toHaveText("Invite copied. Paste it to the usual lot.");
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied).not.toMatch(/Test Ada|Test Ravi/);
    expect(copied.match(/\/invite\/[a-f0-9]{32}/g)).toEqual([`/invite/${token}`]);
    if (consent === "granted") {
      await expect.poll(() => events.map(event => event.name)).toContain("plan_invite_link_copied");
      const copy = events.find(event => event.name === "plan_invite_link_copied")!;
      expect(copy.analyticsConsent).toBe(true);
      expect(copy.props).toEqual({});
      expect(events.map(event => event.name)).not.toContain("plan_invite_sent");
      expect(JSON.stringify(events)).not.toMatch(/Test Ada|Test Ravi|[a-f0-9]{32}/);
    } else {
      expect(events).toEqual([]);
    }
    await page.locator(".lastCrewInvite").screenshot({ path: info.outputPath(`crew-copy-${consent}.png`) });
    await settled();
  });
}

test("invite loop: a guest account replies, leaves, is removed by the host and rejoins", async ({ page, browser, ownClientIp }, testInfo) => {
  const host = await seedRealPlanHost(page);
  accounts.push(host);
  await completeRealPlanHostOnboarding(page);
  const planId = await lockInAPlan(page);
  const state = await page.evaluate(async ({ id, headers }) => (await fetch(`/api/plans/${id}`, { headers })).json() as Promise<{ inviteToken?: string | null }>, { id: planId, headers: planReadHeaders(host.accessToken) });
  expect(state.inviteToken).toBeTruthy();
  const token = state.inviteToken as string;

  const guestContext = await browser.newContext({
    ...testInfo.project.use,
    extraHTTPHeaders: { ...testInfo.project.use.extraHTTPHeaders, "x-real-ip": ownClientIp },
  });
  try {
    const guestPage = await guestContext.newPage();
    const guest = await seedRealPlanHost(guestPage);
    accounts.push(guest);
    await completeRealPlanHostOnboarding(guestPage);
    await guestPage.goto(`/invite/${token}`);
    const replyingAs = guestPage.locator(".inviteRsvp__as");
    await expect(replyingAs).toHaveText(/^Replying as @/);
    const handle = (await replyingAs.textContent())!.replace("Replying as ", "");
    const guestRow = guestPage.locator(".inviteRsvp__guest", { hasText: handle });

    await reply(guestPage, "Going");
    await expect(guestRow.locator(".inviteRsvp__guestStatus")).toHaveText("Going");
    expect(await seat(guestPage, planId, guest.accessToken)).toMatchObject({ active: true, role: "guest" });

    await reply(guestPage, "Maybe");
    await expect(guestRow.locator(".inviteRsvp__guestStatus")).toHaveText("Maybe");
    expect((await seat(guestPage, planId, guest.accessToken)).active).toBe(false);

    await reply(guestPage, "Going");
    expect(await seat(guestPage, planId, guest.accessToken)).toMatchObject({ active: true, role: "guest" });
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
    expect((await seat(guestPage, planId, guest.accessToken)).active).toBe(false);

    // The removed guest can answer again and takes a fresh seat.
    await guestPage.goto(`/invite/${token}`);
    await reply(guestPage, "Going");
    await expect(guestRow.locator(".inviteRsvp__guestStatus")).toHaveText("Going");
    expect(await seat(guestPage, planId, guest.accessToken)).toMatchObject({ active: true, role: "guest" });
  } finally {
    await guestContext.close();
  }
});
