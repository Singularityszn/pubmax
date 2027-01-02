import { isNonPublicVenueName } from "@/lib/venueKindFilters";
import type { Browser, BrowserContext, Page, Response } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";

import { closeAfterApiSettles, closeSettledPages, completeRealPlanHostOnboarding, planReadHeaders, expectRealPlanAccountReadCookie, seedRealPlanHost } from "./helpers/realPlanAuth";
import { expect, test } from "./helpers/ownClientIp";
import { chooseDescribeFirstStopCount, describeFirstQuery, describeFirstSubmit } from "./helpers/planDescribeFirst";
import { setFirstPintIn } from "./helpers/planFirstPint";

// Verified local accounts exercise the server's invite and member boundaries.
const accounts: Array<Awaited<ReturnType<typeof seedRealPlanHost>>> = [];
const hostContexts: BrowserContext[] = [];
test.afterEach(async () => {
  await closeSettledPages();
  for (const context of hostContexts.splice(0)) await context.close();
  for (const account of accounts.splice(0)) await account.cleanup();
});

async function signIn(page: Page) {
  await closeAfterApiSettles(page);
  const account = await seedRealPlanHost(page);
  accounts.push(account);
  const handle = await completeRealPlanHostOnboarding(page);
  await expectRealPlanAccountReadCookie(page.context());
  return { ...account, handle };
}

const PLAN_TITLE = "Karan invite spec crawl";
const HOST_NAME = "Karan";

async function createInvite(browser: Browser, baseURL: string, ownClientIp: string) {
  const context = await browser.newContext({ baseURL, extraHTTPHeaders: { "x-real-ip": ownClientIp } });
  hostContexts.push(context);
  const host = await signIn(await context.newPage());
  const request = context.request;
  const venues = ((await (await request.get("/data/venues_slim.json")).json() as { rows: Array<{
    id: string;
    name: string;
    cheapestPrice: number | null;
  }> }).rows).filter((venue) => !isNonPublicVenueName(venue.name)).slice(0, 3);
  expect(venues.length).toBe(3);

  const startTime = new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString();
  const created = await request.post("/api/plans", {
    headers: { authorization: `Bearer ${host.accessToken}`, "idempotency-key": randomUUID() },
    data: {
      title: PLAN_TITLE,
      startTime,
      creatorName: HOST_NAME,
      stops: venues.map((v) => ({ venueId: v.id, venueName: v.name })),
    },
  });
  expect(created.status()).toBe(201);
  const id: string = (await created.json()).plan.plan.id;

  // The creating request context keeps the HttpOnly plan-member-session
  // cookie, so this read comes back on the "member" branch of
  // resolvePlanProjection and carries the real inviteToken.
  const state = await (await request.get(`/api/plans/${id}`, { headers: planReadHeaders(host.accessToken) })).json() as {
    inviteToken?: string | null;
    plan: { startTime: string };
  };
  expect(state.inviteToken).toBeTruthy();
  expect(new Date(state.plan.startTime).toISOString()).toBe(startTime);
  return { token: state.inviteToken as string, venues, startTime: state.plan.startTime, hostHandle: host.handle };
}

const rsvpWrite = (response: Response) =>
  response.request().method() === "POST"
  && /\/api\/(?:invite\/[^/]+\/rsvp|plans\/[^/]+\/invite-rsvp)$/.test(new URL(response.url()).pathname);

test("a signed-out visitor sees the crawl and who's in, replies with a first name, and moves the reply to an account", { tag: "@disposable-plan-auth" }, async ({ browser, baseURL, ownClientIp, page }) => {
  const { token, venues, startTime, hostHandle } = await createInvite(browser, baseURL!, ownClientIp);
  let guestAccessToken: string | null = null;
  const posts: Array<{ path: string; body: unknown; guestAccount: boolean }> = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && /\/api\/(?:invite\/[^/]+\/rsvp|plans\/[^/]+\/invite-rsvp)$/.test(new URL(request.url()).pathname)) {
      posts.push({ path: new URL(request.url()).pathname, body: request.postDataJSON(), guestAccount: guestAccessToken !== null && request.headers().authorization === `Bearer ${guestAccessToken}` });
    }
  });

  // The public page itself: no account and no member cookie, exactly like an
  // uninvited link recipient.
  await page.goto(`/invite/${token}`);
  await expect(page.locator(".invite__title")).toHaveText(PLAN_TITLE);
  await expect(page.locator(".invite__host")).toHaveText(`@${hostHandle} is hosting`);
  await expect(page.locator(".invite__stop")).toHaveCount(3);
  await page.getByText(/^3 pubs/).click();
  for (const venue of venues) {
    await expect(page.locator(".invite__stop", { hasText: venue.name })).toBeVisible();
  }
  // Honesty check: formatPrice(null) returns the literal string "No price",
  // which must never render as if it were a real figure.
  await expect(page.locator(".invite")).not.toContainText("No price");

  // Who's coming stays public.
  await expect(page.locator(".inviteRsvp__who")).toHaveCount(0);
  await expect(page.locator(".inviteRsvp__as")).toHaveCount(0);

  await page.getByRole("button", { name: "Going", exact: true }).click();
  await page.getByLabel("Your first name").fill("Priya");
  const [named] = await Promise.all([
    page.waitForResponse(rsvpWrite),
    page.getByRole("button", { name: "Send reply", exact: true }).click(),
  ]);
  expect(named.status()).toBe(200);
  expect(await named.json()).not.toHaveProperty("memberToken");
  await expect(page.locator(".inviteRsvp__guestName")).toHaveText(["Priya"]);
  // This device knows which reply is its own, so a reload does not ask again.
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "You’re going, Priya" })).toBeVisible();
  await page.getByRole("button", { name: "Sign in or join", exact: true }).click();
  const back = `/invite/${token}?rsvp=going`;
  await expect(page).toHaveURL((url) => url.pathname === "/login" && url.searchParams.get("from") === back);
  expect(posts).toHaveLength(1);

  // Sign-in returns to the address it was handed. The tap is answered once.
  const guest = await signIn(page);
  guestAccessToken = guest.accessToken;
  await page.goto(back);
  const guestRow = page.locator(".inviteRsvp__guest", { hasText: `@${guest.handle}` });
  await expect(guestRow.locator(".inviteRsvp__guestStatus")).toHaveText("Going");
  await expect(page.locator(".inviteRsvp__guest")).toHaveCount(1);
  await expect(page.getByRole("heading", { level: 1, name: "You’re going", exact: true })).toBeVisible();
  await expect(page).toHaveURL((url) => url.pathname === `/invite/${token}` && url.search === "");
  expect(posts).toEqual([
    { path: `/api/invite/${token}/rsvp`, guestAccount: false, body: { status: "going", name: "Priya", startTime } },
    { path: `/api/invite/${token}/rsvp`, guestAccount: true, body: { status: "going", startTime } },
  ]);

  // Back to the same address: the tap was spent, so nothing is sent again.
  await page.goto(back);
  await expect(page.locator(".inviteRsvp__as")).toBeVisible();
  await expect(page).toHaveURL((url) => url.pathname === `/invite/${token}` && url.search === "");
  expect(posts).toHaveLength(2);

  // A signed-in guest changes the reply in place, still as the account.
  await page.getByRole("button", { name: "Maybe", exact: true }).click();
  const [maybe] = await Promise.all([
    page.waitForResponse(rsvpWrite),
    page.getByRole("button", { name: "Send reply", exact: true }).click(),
  ]);
  expect(JSON.parse(maybe.request().postData() ?? "{}")).toMatchObject({ status: "maybe", startTime });
  expect(maybe.status()).toBe(200);
  expect(posts.at(-1)?.guestAccount).toBe(true);
  await expect(guestRow.locator(".inviteRsvp__guestStatus")).toHaveText("Maybe");

  const mapLink = page.getByRole("link", { name: "Open on the map", exact: true, includeHidden: true });
  const mapUrl = new URL((await mapLink.getAttribute("href")) ?? "", "http://localhost");
  expect(mapUrl.searchParams.get("pubs")).toBe(venues.map((venue) => venue.id).join(","));

  const [calendar] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Add to calendar" }).click(),
  ]);
  const calendarText = await readFile(await calendar.path(), "utf8");
  expect(calendar.suggestedFilename()).toMatch(/\.ics$/);
  expect(calendarText).toContain(`SUMMARY:${PLAN_TITLE}\r\n`);
  expect(calendarText).toContain(`DTSTART:${new Date(startTime).toISOString().slice(0, 19).replace(/[-:]/g, "")}Z\r\n`);
  expect(calendarText).toContain("TRIGGER:-PT60M\r\n");
  // A production build links to the public site, whatever origin serves the page.
  expect(calendarText.replace(/\r\n /g, "")).toMatch(new RegExp(`Check the latest plan: https?://[^/]+/invite/${token}\\\\n`));
});

test("a reply link nobody tapped on this device records nothing", { tag: "@disposable-plan-auth" }, async ({ browser, baseURL, ownClientIp, page }) => {
  const { token } = await createInvite(browser, baseURL!, ownClientIp);
  const guest = await signIn(page);
  const posts: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && /\/api\/(?:invite\/[^/]+\/rsvp|plans\/[^/]+\/invite-rsvp)$/.test(new URL(request.url()).pathname)) posts.push(request.url());
  });

  await page.goto(`/invite/${token}?rsvp=going`);
  await expect(page.locator(".inviteRsvp__as")).toHaveText(`Replying as @${guest.handle}`);
  await expect(page).toHaveURL((url) => url.pathname === `/invite/${token}` && url.search === "");
  await expect(page.locator(".inviteRsvp__who")).toHaveCount(0);
  expect(posts).toHaveLength(0);
});

async function openHydratedPlanComposer(page: Page): Promise<void> {
  await page.goto("/plan");
  await chooseDescribeFirstStopCount(page, 4);
}

test("Copy invite link shows for the host's own session and never for an anonymous visitor", { tag: "@disposable-plan-auth" }, async ({
  page,
  browser,
}) => {
  await signIn(page);
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "share", { value: undefined, configurable: true });
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.localStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
    // The identity nudge (lib/identityNudge.ts) fires after the first
    // qualifying plan action — a real signed-out UX, but noise for this test,
    // which only cares about the invite-link control. Pre-dismissing it keeps
    // the cooldown gate shut, the same way it would for a returning visitor.
    window.localStorage.setItem("pubmax:identityNudge:dismissedAt:v1", String(Date.now()));
  });
  await page.clock.setFixedTime(new Date());
  await openHydratedPlanComposer(page);
  await describeFirstQuery(page).fill("Quiet in Clapham for 4, not pricey");
  await describeFirstSubmit(page).click();
  // The route names the area it understood (the area picker itself is behind Tune details).
  await expect(page.getByRole("heading", { name: /^(Tonight|Today|Tomorrow night) in Clapham$/ })).toBeVisible();
  await expect(page.getByText("Route ready.")).toBeVisible();
  // Evening defaults can land in the past after ~19:00 London; a past First
  // pint keeps Lock disabled. Setting a future time marks the route stale, so
  // regenerate before locking.
  await setFirstPintIn(page, 3 * 60);
  await page.getByRole("button", { name: "Regenerate route" }).click();
  await expect(page.getByText("Route refreshed.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Save plan" })).toBeEnabled();
  await page.getByRole("button", { name: "Save plan" }).click();
  await expect(page).toHaveURL(/\/plan\/[0-9a-f-]{36}(?:#share)?$/);

  // WhatsApp is available alongside the main invite action.
  await expect(page.getByRole("link", { name: "Send on WhatsApp" })).toBeVisible();

  // The host's own tab: the control appears once capability + inviteToken resolve.
  const copyButton = page.getByRole("button", { name: "Copy invite link" });
  await expect(copyButton).toBeVisible();
  await copyButton.click();
  await expect(page.locator(".planHostInviteLink__status")).toHaveText("Link copied.");

  // AND NO FLOATING CONTROL STANDS ON IT AT 390. PlanAstra could not click
  // this control in 30 seconds: Playwright resolved it and reported it
  // obscured, the create action sitting over the card's right edge. That
  // control left with the five-tab dock (captain, 1 Nov 2026).
  //
  // The owner check admits the night-mode surface by name. A plan whose first
  // pint is a few hours out engages Night Mode, which is deliberately the
  // whole screen while it is engaged and carries its own way out (the consent
  // card stands down under it for the same reason). That is a surface, not a
  // control floating over one, and it is not what this row is about.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(copyButton).toBeVisible();
  // The crew sections above it load late and push the button down, so each try scrolls again.
  await expect(async () => {
    await copyButton.scrollIntoViewIfNeeded();
    const copyOwner = await copyButton.evaluate((button) => {
      const rect = button.getBoundingClientRect();
      const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
      if (!hit) return "nothing";
      if (hit === button || button.contains(hit)) return "copy";
      if (hit.closest(".createFabRoot")) return "create action";
      if (hit.closest(".nightCrawl")) return "night mode";
      return hit.tagName.toLowerCase();
    });
    expect(["copy", "night mode"]).toContain(copyOwner);
  }).toPass({ timeout: 20_000 });

  // A genuinely anonymous visitor to the exact same URL never sees it — no
  // capability in this fresh browser context's memory, and the server page
  // itself only ever carries the privacy-safe preview.
  const anonymous = await browser.newContext();
  const anonymousPage = await anonymous.newPage();
  await anonymousPage.goto(page.url().replace(/#.*$/, ""));
  await expect(anonymousPage.getByRole("button", { name: "Ask for a new link" })).toBeVisible();
  await expect(anonymousPage.getByRole("heading", { name: /Who.s coming/ })).toHaveCount(0);
  await expect(anonymousPage.getByRole("button", { name: "Copy invite link" })).toHaveCount(0);
  await anonymous.close();
});

// The private one-use invite a host makes in the collaboration panel is 64
// lowercase hex characters, and the join route redeems it. The crew panel
// used to accept only the 32-hex classic link, so a fresh guest got "This
// invite link isn't valid" and no form. This drives the host's own control and
// a guest in a fresh browser through the real join.
test("a fresh guest opens the host's private one-use invite and joins the crew", { tag: "@disposable-plan-auth" }, async ({ page, browser, baseURL, ownClientIp }) => {
  const quietFirstRun = () => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.localStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.localStorage.setItem("pubmaxx:analytics-consent:v1", "denied");
    window.localStorage.setItem("pubmax:identityNudge:dismissedAt:v1", String(Date.now()));
  };
  const host = await signIn(page);
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.addInitScript(quietFirstRun);

  const venues = ((await (await page.request.get("/data/venues_slim.json")).json() as { rows: Array<{
    id: string;
    name: string;
  }> }).rows).filter((venue) => !isNonPublicVenueName(venue.name)).slice(0, 3);
  expect(venues.length).toBe(3);
  // The browser context's own request keeps the host's member session cookie.
  const created = await page.request.post("/api/plans", {
    headers: { authorization: `Bearer ${host.accessToken}`, "x-real-ip": ownClientIp, "idempotency-key": randomUUID() },
    data: {
      title: "Private invite spec crawl",
      startTime: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString(),
      creatorName: HOST_NAME,
      stops: venues.map((v) => ({ venueId: v.id, venueName: v.name })),
    },
  });
  expect(created.status()).toBe(201);
  const planId: string = (await created.json()).plan.plan.id;
  await page.goto(`/plan/${planId}`);

  const createInvite = page.getByRole("button", { name: "Create invite" });
  const inviteLink = page.locator('output[aria-label="Private invite link"]');
  await expect(createInvite).toBeVisible({ timeout: 30_000 });
  await expect(async () => {
    await createInvite.click();
    await expect(inviteLink).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
  const inviteUrl = ((await inviteLink.textContent()) ?? "").trim();
  const inviteToken = decodeURIComponent(new URL(inviteUrl).hash.replace(/^#invite=/, ""));
  expect(inviteToken).toMatch(/^[0-9a-f]{64}$/);

  const guest = await browser.newContext({ baseURL, extraHTTPHeaders: { "x-real-ip": ownClientIp } });
  hostContexts.push(guest);
  await guest.addInitScript(quietFirstRun);
  const guestPage = await guest.newPage();
  const guestAccount = await signIn(guestPage);
  await guestPage.goto(inviteUrl);
  await expect(guestPage.getByText(`Joining as @${guestAccount.handle}`, { exact: true })).toBeVisible();
  await expect(guestPage.getByRole("button", { name: "Ask for a new link" })).toHaveCount(0);

  const [joined] = await Promise.all([
    guestPage.waitForResponse((response) =>
      response.request().method() === "POST"
      && new URL(response.url()).pathname === `/api/plans/${planId}/join`,
    ),
    guestPage.getByRole("button", { name: "Join" }).click(),
  ]);
  // The same unchanged token, accepted by the unchanged join route.
  expect(JSON.parse(joined.request().postData() ?? "{}")).toMatchObject({ inviteToken });
  expect(joined.status()).toBe(200);
  await expect(guestPage.getByRole("group", { name: "Update your status" })).toBeVisible();
  expect(new URL(guestPage.url()).hash).toBe("");
});
