import { isNonPublicVenueName } from "@/lib/venueKindFilters";
import type { Browser, BrowserContext, Page } from "@playwright/test";
import { randomUUID } from "node:crypto";

import { completeRealPlanHostOnboarding, planReadHeaders, expectRealPlanAccountReadCookie, seedRealPlanHost } from "./helpers/realPlanAuth";
import { expectHydrated } from "./helpers/streamedPage";
import { expect, test } from "./helpers/ownClientIp";

type Venue = {
  id: string;
  name: string;
};

const accounts: Array<Awaited<ReturnType<typeof seedRealPlanHost>>> = [];
const hostContexts: BrowserContext[] = [];
test.afterEach(async () => {
  for (const context of hostContexts.splice(0)) await context.close();
  for (const account of accounts.splice(0)) await account.cleanup();
});

async function signInAccount(page: Page) {
  const account = await seedRealPlanHost(page);
  accounts.push(account);
  const handle = await completeRealPlanHostOnboarding(page);
  await expectRealPlanAccountReadCookie(page.context());
  return { ...account, handle };
}

async function createInvite(
  browser: Browser,
  baseURL: string,
  ownClientIp: string,
  stopCount = 3,
): Promise<{ token: string; venues: Venue[] }> {
  const context = await browser.newContext({ baseURL, extraHTTPHeaders: { "x-real-ip": ownClientIp } });
  hostContexts.push(context);
  const host = await signInAccount(await context.newPage());
  const request = context.request;
  const venues = ((await (await request.get("/data/venues_slim.json")).json()) as { rows: Venue[] }).rows.filter((venue) => !isNonPublicVenueName(venue.name)).slice(0, stopCount);
  expect(venues).toHaveLength(stopCount);

  const created = await request.post("/api/plans", {
    headers: { authorization: `Bearer ${host.accessToken}`, "idempotency-key": randomUUID() },
    data: {
      title: "Mobile invite map handoff",
      startTime: new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString(),
      creatorName: "Karan",
      stops: venues.map((venue) => ({ venueId: venue.id, venueName: venue.name })),
    },
  });
  expect(created.status()).toBe(201);

  const id: string = ((await created.json()) as { plan: { plan: { id: string } } }).plan.plan.id;
  const state = (await (await request.get(`/api/plans/${id}`, { headers: planReadHeaders(host.accessToken) })).json()) as { inviteToken?: string | null };
  expect(state.inviteToken).toBeTruthy();

  return { token: state.inviteToken as string, venues };
}

async function captureAnalytics(page: Page): Promise<unknown[]> {
  const payloads: unknown[] = [];
  await page.route("**/api/events", async (route) => {
    const raw = route.request().postData();
    if (raw) payloads.push(JSON.parse(raw));
    await route.fulfill({ status: 204, headers: { "cache-control": "no-store" } });
  });
  return payloads;
}

test("a guest replies on a phone, and finds the pubs on the map before and after", { tag: "@disposable-plan-auth" }, async ({ browser, baseURL, ownClientIp, page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const guest = await signInAccount(page);
  await page.addInitScript(() => {
    localStorage.setItem("pubmaxx:analytics-consent:v1", "granted");
  });
  const analytics = await captureAnalytics(page);
  const { token, venues } = await createInvite(browser, baseURL!, ownClientIp);
  const tabs = page.locator(".mobileTabBar");
  const handoff = page.getByRole("link", { name: "Open on the map" });

  // An unanswered invite has one job, so the app's own tabs wait.
  await page.goto(`/invite/${token}`);
  await expect(page.locator(".inviteRsvp__as")).toHaveText(`Replying as @${guest.handle}`);
  await expect(tabs).toBeHidden();
  await page.getByText(/^3 pubs/).click();
  await expect(handoff).toBeVisible();

  await page.getByRole("button", { name: "Going", exact: true }).click();
  for (const width of [320, 430, 390]) {
    await page.setViewportSize({ width, height: 844 });
    const choices = await page.locator(".inviteRsvp__statusButton").evaluateAll((buttons) => buttons.map((button) => button.getBoundingClientRect().top));
    expect(new Set(choices).size, `the three replies share a row at ${width}px`).toBe(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
  await page.getByRole("button", { name: "Send reply", exact: true }).click();

  const answer = page.getByRole("heading", { level: 1, name: "You’re going", exact: true });
  await expect(answer).toBeFocused();
  await expect(tabs).toBeVisible();
  await expect(page.locator(".inviteRsvp__summary")).toHaveText("1 going");

  await page.getByRole("button", { name: "Change reply", exact: true }).click();
  await page.getByRole("button", { name: "Maybe", exact: true }).click();
  await page.getByRole("button", { name: "Send reply", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "You might go", exact: true })).toBeVisible();
  await expect(page.locator(".inviteRsvp__summary")).toHaveText("1 maybe");

  await handoff.click();
  await expect(page).toHaveURL((url) =>
    url.pathname === "/map" &&
    url.searchParams.get("mode") === "build" &&
    url.searchParams.get("pubs") === venues.map((venue) => venue.id).join(","),
  );
  await expect.poll(() => analytics.filter((payload) => (
    payload && typeof payload === "object"
    && (payload as { name?: unknown }).name === "invite_map_opened"
  )).length).toBe(1);

  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`/invite/${token}$`));
  await expect(page.getByRole("heading", { level: 1, name: "You might go", exact: true })).toBeVisible();
});

test("a Maybe reply waits for the account, and one pub opens on its own on the map", { tag: "@disposable-plan-auth" }, async ({ browser, baseURL, ownClientIp, page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const guest = await signInAccount(page);
  const { token, venues } = await createInvite(browser, baseURL!, ownClientIp, 1);
  const identityHeld = Promise.withResolvers<void>();
  const releaseIdentity = Promise.withResolvers<void>();
  await page.route((url) => url.pathname === "/api/identity/handle/current", async (route) => {
    const response = await route.fetch({ headers: { ...route.request().headers(), "x-real-ip": ownClientIp } });
    identityHeld.resolve();
    await releaseIdentity.promise;
    await route.fulfill({ response });
  });

  try {
    await page.goto(`/invite/${token}`);
    await identityHeld.promise;
    const statusRow = page.locator(".inviteRsvp__statusRow");
    await expect(statusRow.getByRole("button")).toHaveCount(3);
    for (const name of ["Going", "Maybe", "Can't go"]) {
      await expect(statusRow.getByRole("button", { name, exact: true })).toBeDisabled();
    }
    releaseIdentity.resolve();
    await expect(page.locator(".inviteRsvp__as")).toHaveText(`Replying as @${guest.handle}`);
    for (const name of ["Going", "Maybe", "Can't go"]) {
      await expect(statusRow.getByRole("button", { name, exact: true })).toBeEnabled();
    }
    const maybe = page.getByRole("button", { name: "Maybe", exact: true });
    await expectHydrated(maybe);
    await maybe.click();
    await expect(maybe).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("button", { name: "Send reply", exact: true }).click();

    await expect(page.getByRole("heading", { level: 1, name: "You might go", exact: true })).toBeVisible();
    const handoff = page.getByRole("link", { name: "Open on the map", includeHidden: true });
    await expect(handoff).toHaveAttribute("href", `/map?sel=${encodeURIComponent(venues[0]!.id)}`);
  } finally {
    releaseIdentity.resolve();
  }
});

test("a failed reply keeps the form", { tag: "@disposable-plan-auth" }, async ({ browser, baseURL, ownClientIp, page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signInAccount(page);
  const { token } = await createInvite(browser, baseURL!, ownClientIp);

  await page.route(/\/api\/invite\/[^/]+\/rsvp$/, async (route) => {
    await route.fulfill({
      status: 503,
      contentType: "application/json",
      body: JSON.stringify({ error: "temporarily unavailable" }),
    });
  });

  await page.goto(`/invite/${token}`);
  await expect(page.locator(".invite__mapLink")).toHaveCount(1);
  await page.getByRole("button", { name: "Maybe", exact: true }).click();
  await page.getByRole("button", { name: "Send reply", exact: true }).click();

  await expect(page.locator(".inviteRsvp__error")).toHaveText("Couldn't send your reply.");
  // A refused reply keeps the form and the choice.
  await expect(page.getByRole("button", { name: "Send reply", exact: true })).toBeEnabled();
  await expect(page.locator(".invite__mapLink")).toHaveCount(1);
  await expect(page.locator(".inviteRsvp__guest")).toHaveCount(0);
});

test("guest RSVP rejects a success response without a valid summary", { tag: "@disposable-plan-auth" }, async ({ browser, baseURL, ownClientIp, page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signInAccount(page);
  const { token } = await createInvite(browser, baseURL!, ownClientIp);

  await page.route(/\/api\/invite\/[^/]+\/rsvp$/, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ summary: {} }),
    });
  });

  await page.goto(`/invite/${token}`);
  await page.getByRole("button", { name: "Going", exact: true }).click();
  await page.getByRole("button", { name: "Send reply", exact: true }).click();

  await expect(page.locator(".inviteRsvp__error")).toHaveText("Couldn't send your reply.");
  // A refused reply keeps the form and the choice.
  await expect(page.getByRole("button", { name: "Send reply", exact: true })).toBeEnabled();
  await expect(page.locator(".invite__mapLink")).toHaveCount(1);
  await expect(page.locator(".inviteRsvp__guest")).toHaveCount(0);
});
