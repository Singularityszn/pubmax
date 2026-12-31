import { isNonPublicVenueName } from "@/lib/venueKindFilters";
import type { APIRequestContext, BrowserContext, Page } from "@playwright/test";
import { randomUUID } from "node:crypto";

import { expect, test } from "./helpers/ownClientIp";
import { completeRealPlanHostOnboarding, planReadHeaders, planWriteHeaders, seedRealPlanHost } from "./helpers/realPlanAuth";

// Only the account bound to the completed Plan's host seat reads its receipt.
// The disposable runner verifies both accounts through the real local GoTrue.

async function completedPlanWithGuest(
  host: APIRequestContext,
  guest: APIRequestContext,
  hostAccessToken: string,
  guestAccessToken: string,
  ownClientIp: string,
) {
  const venueResponse = await host.get("/data/venues_slim.json");
  const venues = ((await venueResponse.json() as { rows: Array<{ id: string; name: string }> }).rows)
    .filter((venue) => !isNonPublicVenueName(venue.name)).slice(0, 3);
  const createdResponse = await host.post("/api/plans", {
    headers: { "idempotency-key": randomUUID(), authorization: `Bearer ${hostAccessToken}`, "x-real-ip": ownClientIp },
    data: {
      title: "Receipt night",
      creatorName: "Receipt host",
      startTime: new Date().toISOString(),
      stops: venues.map((venue) => ({ venueId: venue.id, venueName: venue.name })),
    },
  });
  expect(createdResponse.status()).toBe(201);
  const created = await createdResponse.json() as { plan: { plan: { id: string } }; memberToken: string };
  const planId = created.plan.plan.id;
  const hostToken = created.memberToken;
  const hostRead = await (await host.get(`/api/plans/${planId}`, {
    headers: { ...planReadHeaders(hostAccessToken, hostToken), "x-real-ip": ownClientIp },
  })).json() as { inviteToken: string };
  const joined = await guest.post(`/api/plans/${planId}/join`, {
    headers: { "idempotency-key": randomUUID(), authorization: `Bearer ${guestAccessToken}`, "x-real-ip": ownClientIp },
    data: { inviteToken: hostRead.inviteToken },
  });
  expect(joined.ok()).toBe(true);
  expect((await host.post(`/api/plans/${planId}/actions`, {
    headers: { ...planWriteHeaders(hostAccessToken, hostToken, ownClientIp), "idempotency-key": randomUUID() },
    data: { type: "arrived", stopPosition: 0 },
  })).ok()).toBe(true);
  expect((await host.post(`/api/plans/${planId}/complete`, {
    headers: planWriteHeaders(hostAccessToken, hostToken, ownClientIp),
    data: {
      expectedRouteRevision: 1,
      ending: "get_home",
      endingSelection: {
        kind: "get_home",
        optionId: "transport:nearest-station",
        evidenceSnapshot: { label: "Nearest station", confidence: "unknown" },
      },
    },
  })).ok()).toBe(true);
  return planId;
}

async function openPlan(page: Page, planId: string, member: boolean): Promise<void> {
  await page.addInitScript(() => window.localStorage.setItem("pubmax-tour-v1-done", "1"));
  const read = page.waitForResponse(async (response) => {
    if (!response.url().endsWith(`/api/plans/${planId}`) || response.request().method() !== "GET") return false;
    const body = await response.json().catch(() => null) as { stops?: unknown; visibility?: unknown } | null;
    return member ? Array.isArray(body?.stops) : body?.visibility === "preview";
  });
  await page.goto(`/plan/${planId}`);
  await read;
}

async function expectPrivateReceipt(api: APIRequestContext, planId: string, accessToken?: string): Promise<void> {
  const response = await api.get(`/api/plans/${planId}?view=receipt`, {
    headers: accessToken ? { authorization: `Bearer ${accessToken}` } : {},
  });
  expect(response.status()).toBe(403);
  expect(await response.text()).not.toContain("Receipt night");
}

test("a host capability cookie without its bound account shows no Night Receipt", async ({ page, browser, ownClientIp }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const host = await seedRealPlanHost(page);
  const accounts = [host];
  const contexts: BrowserContext[] = [];
  try {
    await completeRealPlanHostOnboarding(page);
    const guestContext = await browser.newContext({
      ...testInfo.project.use,
      extraHTTPHeaders: { "x-real-ip": ownClientIp },
    });
    contexts.push(guestContext);
    const guestPage = await guestContext.newPage();
    const guest = await seedRealPlanHost(guestPage);
    accounts.push(guest);
    const guestHandle = await completeRealPlanHostOnboarding(guestPage);
    const planId = await completedPlanWithGuest(page.request, guestPage.request, host.accessToken, guest.accessToken, ownClientIp);
    const hostCookie = (await page.context().cookies()).find((cookie) => cookie.name === `pubmax_plan_member_${planId}`);
    expect(hostCookie).toBeDefined();

    await openPlan(page, planId, true);
    await expect(page.getByRole("heading", { name: /Who.s coming/ })).toBeVisible();
    const receipt = page.getByRole("region", { name: "Your receipt" });
    await expect(receipt).toBeVisible();
    await expect(receipt.getByText("Receipt night", { exact: true })).toBeVisible();
    await expect(receipt.getByText(`@${guestHandle}`, { exact: true })).toHaveCount(0);

    await openPlan(guestPage, planId, true);
    await expect(guestPage.getByRole("heading", { name: /Who.s coming/ })).toBeVisible();
    await expect(guestPage.getByText(`@${guestHandle}`, { exact: true }).first()).toBeVisible();
    await expect(guestPage.getByRole("region", { name: "Your receipt" })).toHaveCount(0);
    await expectPrivateReceipt(guestPage.request, planId, guest.accessToken);

    // A different signed-in account cannot use the host's genuine cookie.
    await guestContext.addCookies([hostCookie!]);
    await expectPrivateReceipt(guestPage.request, planId, guest.accessToken);
    await openPlan(guestPage, planId, false);
    await expect(guestPage.getByRole("region", { name: "Your receipt" })).toHaveCount(0);

    const signedOutContext = await browser.newContext({
      ...testInfo.project.use,
      viewport: { width: 390, height: 844 },
      extraHTTPHeaders: { "x-real-ip": ownClientIp },
    });
    contexts.push(signedOutContext);
    await signedOutContext.addCookies([hostCookie!]);
    const signedOutPage = await signedOutContext.newPage();
    await expectPrivateReceipt(signedOutPage.request, planId);
    const refusedArrival = await signedOutPage.request.post(`/api/plans/${planId}/actions`, {
      headers: { "idempotency-key": randomUUID() },
      data: { type: "arrived", stopPosition: 0 },
    });
    expect(refusedArrival.status()).toBe(401);
    expect(await refusedArrival.json()).toMatchObject({ code: "PLAN_SIGN_IN_REQUIRED" });
    await openPlan(signedOutPage, planId, false);
    await expect(signedOutPage.getByRole("heading", { level: 1, name: /^Your night out/ })).toBeVisible();
    await expect(signedOutPage.locator("#crew").getByRole("status")).toHaveText(/Only people on the plan can see this list|Open the invite link from your host/);
    await expect(signedOutPage.getByRole("heading", { name: /Who.s coming/ })).toHaveCount(0);
    await expect(signedOutPage.getByRole("region", { name: "Your receipt" })).toHaveCount(0);

    const publicContext = await browser.newContext({ ...testInfo.project.use });
    contexts.push(publicContext);
    const publicPage = await publicContext.newPage();
    await openPlan(publicPage, planId, false);
    await expect(publicPage.getByRole("region", { name: "Your receipt" })).toHaveCount(0);
    await expectPrivateReceipt(publicPage.request, planId);
    expect(await (await publicPage.request.get(`/plan/${planId}`)).text()).not.toContain("Receipt night");
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
    await Promise.all(accounts.map((account) => account.cleanup()));
  }
});
