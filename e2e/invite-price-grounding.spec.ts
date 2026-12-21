import type { Browser, BrowserContext, Page, Request as PageRequest } from "@playwright/test";
import { randomUUID } from "node:crypto";

import { expect, test } from "./helpers/ownClientIp";
import { completeRealPlanHostOnboarding, planReadHeaders, seedRealPlanHost } from "./helpers/realPlanAuth";
import { slimListedPrice } from "./helpers/slimListedPrice";

const SHAKESPEARES_HEAD = slimListedPrice("venue-e1srzr");
const GOLDEN_LION = slimListedPrice("venue-15i2wst");
// The invite shows one pint per person at each stop as a cost per head.
const SPEND_LABEL = `£${(SHAKESPEARES_HEAD.priceGbp + GOLDEN_LION.priceGbp).toFixed(2)} a head`;

// Saving a Plan needs an account the server verifies, so a real host makes
// each plan in its own context on the disposable Plan auth runner.
const hostContexts: BrowserContext[] = [];
const hosts: Array<Awaited<ReturnType<typeof seedRealPlanHost>>> = [];
// An open Plan page keeps calling Plan RPCs that lock the plan row, and an account
// deletion that meets one can fail. So each page stops calling the API, the server
// answers every call already sent, and only then does the page close and the
// accounts go. The app aborts some calls the server is still running, so its abort
// rejects at once in the page while the request stays out until the server answers,
// and the page then reads the answer so the request can finish.
const closePages: Array<() => Promise<void>> = [];
async function closeAfterApiSettles(page: Page) {
  await page.addInitScript(() => {
    const send = window.fetch.bind(window);
    window.fetch = (input, init) => {
      const signal = init?.signal;
      if (!signal || signal.aborted || init.keepalive || input instanceof Request) return send(input, init);
      const { origin, pathname } = new URL(input, location.href);
      if (origin !== location.origin || !pathname.startsWith("/api/")) return send(input, init);
      const answer = send(input, { ...init, signal: undefined });
      return new Promise((resolve, reject) => {
        const stop = () => {
          reject(signal.reason);
          void answer.then((response) => response.arrayBuffer()).catch(() => undefined);
        };
        signal.addEventListener("abort", stop, { once: true });
        answer.then(resolve, reject).finally(() => signal.removeEventListener("abort", stop));
      });
    };
  });
  const open = new Set<PageRequest>();
  page.on("request", (request) => { if (new URL(request.url()).pathname.startsWith("/api/")) open.add(request); });
  page.on("requestfinished", (request) => open.delete(request));
  page.on("requestfailed", (request) => open.delete(request));
  closePages.push(async () => {
    await page.route("**/api/**", (route) => route.abort());
    await expect.poll(() => open.size).toBe(0);
    await page.close();
  });
}
test.afterEach(async () => {
  for (const close of closePages.splice(0)) await close();
  for (const context of hostContexts.splice(0)) await context.close();
  for (const host of hosts.splice(0).reverse()) await host.cleanup();
});

async function createPlan(browser: Browser, baseURL: string, ownClientIp: string, title: string, stops: Array<{ venueId: string; venueName: string }>) {
  const context = await browser.newContext({ baseURL, extraHTTPHeaders: { "x-real-ip": ownClientIp } });
  hostContexts.push(context);
  const hostPage = await context.newPage();
  await closeAfterApiSettles(hostPage);
  const host = await seedRealPlanHost(hostPage);
  hosts.push(host);
  await completeRealPlanHostOnboarding(hostPage);
  const created = await context.request.post("/api/plans", {
    headers: { authorization: `Bearer ${host.accessToken}`, "idempotency-key": randomUUID() },
    data: { title, creatorName: "Local host", startTime: new Date(Date.now() + 3 * 3600_000).toISOString(), stops },
  });
  expect(created.status()).toBe(201);
  const id: string = (await created.json()).plan.plan.id;
  const { inviteToken } = await (await context.request.get(`/api/plans/${id}`, { headers: planReadHeaders(host.accessToken) })).json() as { inviteToken?: string | null };
  expect(inviteToken).toBeTruthy();
  return { id, inviteToken: inviteToken as string };
}

test.beforeEach(async ({ page }) => {
  await closeAfterApiSettles(page);
  await page.addInitScript(() => {
    localStorage.setItem("pubmaxx:analytics-consent:v1", "denied");
    localStorage.setItem("pubmax-tour-v1-done", "1");
    localStorage.setItem("pubmax:identityNudge:dismissedAt:v1", String(Date.now()));
    sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
  });
});

for (const width of [390, 1440]) {
  test(`invite pint prices keep their unit without source text at ${width}px`, { tag: "@disposable-plan-auth" }, async ({ browser, baseURL, ownClientIp, page }) => {
    const { inviteToken } = await createPlan(browser, baseURL!, ownClientIp, "Local invite price proof", [
      { venueId: "venue-e1srzr", venueName: "Shakespeares Head (Soho)" },
      { venueId: "venue-15i2wst", venueName: "Golden Lion (Soho)" },
    ]);
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`/invite/${inviteToken}`);
    await expect(page.locator(".invite__spend")).toHaveText(SPEND_LABEL);
    await expect(page.locator(".invite__spend + .invite__softNote")).toHaveText("One pint per person at each stop.");
    const stop = page.locator(".invite__stop").filter({ hasText: "Shakespeares Head" });
    await expect(stop).not.toContainText(`Listed by ${SHAKESPEARES_HEAD.source}`);
    await expect(stop.getByRole("link", { name: "Pint Prices", exact: true })).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
}

// A guest whose member cookie on the plan is not the account's reply gets
// 403 PLAN_INVITE_RSVP_FORBIDDEN (__tests__/planInviteRsvpModerationRoute.test.ts).
// That pairing needs two accounts in one browser, so the refusal is answered in
// the page, and this proves the way back to the plan.
test("a guest who joined on the plan can return there from an RSVP ownership refusal", { tag: "@disposable-plan-auth" }, async ({ browser, baseURL, ownClientIp, page }) => {
  test.setTimeout(60_000);
  const { id, inviteToken } = await createPlan(browser, baseURL!, ownClientIp, "Local existing crew proof", [
    { venueId: "venue-e1srzr", venueName: "Shakespeares Head (Soho)" },
  ]);
  await page.setViewportSize({ width: 390, height: 900 });
  const guest = await seedRealPlanHost(page);
  hosts.push(guest);
  const handle = await completeRealPlanHostOnboarding(page);
  await page.route(`**/api/plans/${id}/invite-rsvp`, async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    await route.fulfill({
      status: 403,
      json: { error: "Change your crew status on the plan.", code: "PLAN_INVITE_RSVP_FORBIDDEN" },
    });
  });
  await page.goto(`/plan/${id}#invite=${inviteToken}`);
  await page.getByRole("button", { name: "I’m in", exact: true }).click();
  await expect(page.locator(".planCrew")).toContainText(`@${handle}`);
  await page.goto(`/invite/${inviteToken}`);
  await expect(page.locator(".inviteRsvp__as")).toHaveText(`Replying as @${handle}`);
  await page.getByRole("button", { name: "Maybe", exact: true }).click();
  await expect(page.getByRole("button", { name: "Maybe", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "RSVP", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Change your crew status on the plan." })).toBeVisible();
  const recovery = page.getByRole("link", { name: "Open the plan", exact: true });
  await expect(recovery).toHaveAttribute("href", `/plan/${id}`);
  await recovery.click();
  await expect(page.getByRole("group", { name: "Update your status", exact: true })).toBeVisible();
});
