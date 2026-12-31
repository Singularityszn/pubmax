import { randomUUID } from "node:crypto";
import { expect, type APIResponse, type Page, type Route } from "@playwright/test";
import { test } from "../helpers/ownClientIp";
import { seedRealPlanHost, completeRealPlanHostOnboarding, planReadHeaders } from "../helpers/realPlanAuth";
import { sortDescribeFirst } from "../helpers/planDescribeFirst";
import { setFirstPintIn } from "../helpers/planFirstPint";
import { mobileMapShellControl } from "../helpers/mobileMapShell";
import { installDeterministicMapBasemap } from "../helpers/mapNetworkFixtures";

const uuid = expect.stringMatching(/^[a-f0-9-]{36}$/);
// Playwright's API context pools route.fetch and direct requests across UI steps.
// Close each connection before it can race Next's idle timeout during the next step.
const transportHeaders = { connection: "close" };
test.use({ extraHTTPHeaders: transportHeaders });

type ContractResponse = Pick<APIResponse, "json" | "status" | "url" | "headers">;

async function contract(response: ContractResponse, status: number, shape: unknown) {
  const body = await response.json();
  expect(response.status(), `${response.url()}: ${JSON.stringify(body)}`).toBe(status);
  expect(response.headers()["content-type"]).toContain("application/json");
  expect(body).toMatchObject(shape as Record<string, unknown>);
  return body;
}

async function action(page: Page, path: string, method: string, perform: () => Promise<unknown>, fromPage?: string) {
  const result = page.waitForResponse(async response => new URL(response.url()).pathname === path
    && response.request().method() === method
    && (fromPage === undefined || new URL(await response.request().headerValue("referer") ?? "about:blank").pathname === fromPage)).then(async response => {
      const body = await response.json();
      return { json: async () => body, status: () => response.status(), url: () => response.url(), headers: () => response.headers() };
    });
  await perform();
  return result;
}

async function capturedAction(page: Page, path: string, ownClientIp: string, perform: () => Promise<unknown>) {
  const target = new URL(path, page.url()).href;
  let complete!: (response: APIResponse) => void;
  let refuse!: (error: unknown) => void;
  const captured = new Promise<APIResponse>((resolve, reject) => { complete = resolve; refuse = reject; });
  let mutations = 0;
  const capture = async (route: Route) => {
    if (route.request().method() !== "POST") return route.fallback();
    mutations += 1;
    try {
      const upstream = await route.fetch({
        headers: { ...route.request().headers(), "x-real-ip": ownClientIp },
        maxRedirects: 0, maxRetries: 0,
      });
      const body = await upstream.body();
      await route.fulfill({ response: upstream, body });
      complete(upstream);
    } catch (error) {
      refuse(error);
      await route.abort();
    }
  };
  await page.route(target, capture);
  try {
    const [response] = await Promise.all([captured, perform()]);
    expect(mutations).toBe(1);
    return response;
  } finally { await page.unroute(target, capture); }
}

test("a host and guest complete the dogfood night with real local persistence", async ({ page, browser, ownClientIp }, info) => {
  const guestContext = await browser.newContext({ ...info.project.use, baseURL: info.project.use.baseURL,
    extraHTTPHeaders: { ...transportHeaders, "x-real-ip": ownClientIp } });
  const guest = await guestContext.newPage();
  const hostAccount = await seedRealPlanHost(page);
  const guestAccount = await seedRealPlanHost(guest);
  const errors: string[] = [];
  for (const current of [page, guest]) {
    current.on("pageerror", error => errors.push(error.message));
    await current.addInitScript(() => {
      localStorage.setItem("pubmaxx:analytics-consent:v1", "denied");
      localStorage.setItem("pubmax-tour-v1-done", "1");
      localStorage.setItem("pubmax:map-first-visit-arrival:v1", "dismissed");
      sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
    });
  }
  try {
    const hostHandle = await completeRealPlanHostOnboarding(page);
    const guestHandle = await completeRealPlanHostOnboarding(guest);
    // Both fixtures are adults. Age policy changes have their own launch work.
    for (const [current, account] of [[page, hostAccount], [guest, guestAccount]] as const) {
      await contract(await current.request.patch("/api/identity/onboarding", {
        headers: { authorization: `Bearer ${account.accessToken}` }, data: { dateOfBirth: "1990-01-01" },
      }), 200, { complete: true });
    }

    await test.step("Find a London pub through the mobile map", async () => {
      await installDeterministicMapBasemap(page);
      await page.goto("/map");
      const searchToggle = await mobileMapShellControl(page, "search");
      await searchToggle.click();
      const search = page.getByRole("combobox", { name: "Search pubs" });
      await search.fill("Blackfriar");
      await page.getByRole("option").filter({ hasText: "The Blackfriar" }).first().click();
      await expect(page.getByRole("heading", { name: "The Blackfriar", exact: true }).first()).toBeVisible();
    });

    const planId = await test.step("Generate and save a crawl", async () => {
      await page.goto("/plan");
      await contract(await sortDescribeFirst(page, "Quiet in Clapham for 4, not pricey", { stopCount: 3 }), 200, {
        stops: expect.any(Array),
      });
      await expect(page.getByText("Route ready.")).toBeVisible();
      await setFirstPintIn(page, 120);
      await page.getByRole("button", { name: "Regenerate route" }).click();
      await expect(page.getByText("Route refreshed.")).toBeVisible();
      const title = page.getByLabel("Name the plan");
      await title.focus();
      await expect(title).toBeFocused();
      await expect(page.locator(".planComposer__lock")).toHaveCSS("position", "static");
      await expect(page.getByRole("button", { name: "Save plan" })).toBeEnabled();
      const saved = await capturedAction(page, "/api/plans", ownClientIp, () => page.getByRole("button", { name: "Save plan" }).click());
      const body = await contract(saved, 201, { plan: { plan: { id: uuid } }, role: "host", created: true });
      await expect(page).toHaveURL(new RegExp(`/plan/${body.plan.plan.id}`));
      await page.screenshot({ path: info.outputPath("saved-plan.png") });
      return body.plan.plan.id as string;
    });

    const invite = await test.step("Share a real invitation", async () => {
      await expect(page.getByRole("button", { name: "Copy invite link" })).toBeVisible();
      const state = await contract(await page.request.get(`/api/plans/${planId}`, { headers: planReadHeaders(hostAccount.accessToken) }), 200, { inviteToken: expect.any(String) });
      await expect(page.getByRole("link", { name: "Send on WhatsApp" })).toHaveAttribute("href", /wa\.me|whatsapp/);
      await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
      await page.getByRole("button", { name: "Copy invite link" }).click();
      await expect(async () => {
        expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(`/invite/${state.inviteToken}`);
      }).toPass();
      return state.inviteToken as string;
    });

    await test.step("A signed-out visitor is asked for a first name before replying", async () => {
      const anonymous = await browser.newContext({ ...info.project.use, baseURL: info.project.use.baseURL, viewport: { width: 390, height: 844 },
        extraHTTPHeaders: { ...transportHeaders, "x-real-ip": ownClientIp } });
      try {
        const visitor = await anonymous.newPage();
        const writes: string[] = [];
        visitor.on("request", request => { if (request.method() === "POST" && request.url().includes("/rsvp")) writes.push(request.url()); });
        await visitor.goto(`/invite/${invite}`);
        await visitor.getByRole("button", { name: "Going", exact: true }).click();
        await visitor.getByRole("button", { name: "Send reply", exact: true }).click();
        await expect(visitor.getByText("Add your first name.", { exact: true })).toBeVisible();
        expect(writes).toEqual([]);
        await contract(await visitor.request.post(`/api/invite/${invite}/rsvp`, { data: { status: "going" } }), 401,
          { error: expect.any(String), code: "UNAUTHENTICATED", retryable: false });
      } finally { await anonymous.close(); }
    });

    await test.step("The signed-in guest RSVPs and the host sees the persisted answer", async () => {
      await guest.goto(`/invite/${invite}`);
      await guest.getByRole("button", { name: "Going", exact: true }).click();
      await contract(await action(guest, `/api/invite/${invite}/rsvp`, "POST", () =>
        guest.getByRole("button", { name: "Send reply", exact: true }).click()), 200, { summary: { guests: expect.any(Array) }, isUpdate: false });
      await guest.reload();
      await expect(guest.getByRole("heading", { level: 1, name: "You’re going", exact: true })).toBeVisible();
      await expect(guest.locator(".inviteRsvp__guest", { hasText: `@${guestHandle}` })).toHaveCount(1);
      await page.reload();
      await expect(page.getByRole("region", { name: /Who.s coming/ }).getByText(`@${guestHandle}`, { exact: false })).toBeVisible();
    });

    await test.step("The host opens the saved crawl", async () => {
      await page.getByRole("link", { name: "Offer spare places", exact: true }).click();
      await page.getByRole("button", { name: "Preview in Vibes", exact: true }).click();
      await page.getByRole("textbox", { name: "Message", exact: true }).fill("Three pubs and a catch-up.");
      await contract(await capturedAction(page, `/api/plans/${planId}/open-crew`, ownClientIp, () =>
        page.getByRole("button", { name: /^Post \d+ places? in Vibes$/ }).click()), 201, { crewId: uuid });
      await expect(page).toHaveURL(/\/social\/crews\/[a-f0-9-]{36}/);
      const hostRoster = page.getByRole("region", { name: /Who.s coming/ });
      const hostGuest = hostRoster.getByRole("listitem").filter({ hasText: `@${guestHandle}` });
      await expect(hostGuest).toBeVisible();
      await expect(hostGuest.getByText("In", { exact: true })).toBeVisible();
      await guest.goto(`/invite/${invite}`);
      await expect(guest).toHaveURL(/\/social\/crews\/[a-f0-9-]{36}/);
      await expect(guest.getByRole("heading", { level: 1, name: "You’re in", exact: true })).toBeVisible();
      const guestRoster = guest.getByRole("region", { name: /Who.s coming/ });
      const guestEntry = guestRoster.getByRole("listitem").filter({ hasText: `@${guestHandle}` });
      await expect(guestEntry).toBeVisible();
      await expect(guestEntry.getByText("In", { exact: true })).toBeVisible();
    });

    await test.step("Follow, follow back through Activity, and send a message", async () => {
      await guest.goto(`/u/${hostHandle}`);
      await contract(await action(guest, `/api/profiles/${hostHandle}/follow`, "POST", () =>
        guest.getByRole("button", { name: `Follow @${hostHandle}.`, exact: true }).click()), 200, { following: true, counts: expect.any(Object) });
      await contract(await action(page, "/api/notifications", "GET", () => page.goto("/activity"), "/activity"), 200, {
        notifications: expect.any(Array), unread: expect.any(Number),
      });
      await expect(page.getByText(`@${guestHandle}`, { exact: false }).first()).toBeVisible();
      await contract(await capturedAction(page, `/api/profiles/${guestHandle}/follow`, ownClientIp, () =>
        page.getByRole("button", { name: /Follow back/ }).first().click()), 200, { following: true });
      await guest.reload();
      await expect(guest.locator(".followBtn")).toHaveText("Friends");
      await contract(await capturedAction(guest, "/api/messages", ownClientIp, () =>
        guest.getByRole("button", { name: "Message", exact: true }).click()), 200, { conversationId: expect.any(String) });
      await expect(guest).toHaveURL(/\/messages\/[a-f0-9-]+/);
      await guest.getByRole("textbox", { name: "Message", exact: true }).fill("See you at the first pub.");
      const sent = await action(guest, new URL(guest.url()).pathname.replace("/messages/", "/api/messages/"), "POST", () =>
        guest.getByRole("button", { name: "Send", exact: true }).click());
      await contract(sent, 201, { message: { id: expect.any(String), body: "See you at the first pub." } });
      await contract(await action(page, "/api/messages", "GET", () => page.goto("/messages"), "/messages"), 200, {
        conversations: expect.any(Array), status: "ready",
      });
      await page.locator(".conversationLink").filter({ hasText: guestHandle }).click();
      await expect(page.getByText("See you at the first pub.", { exact: true })).toBeVisible();
    });

    await test.step("A Social text post reaches the other account", async () => {
      await guest.goto("/social");
      await guest.getByRole("button", { name: "Write a post", exact: true }).click();
      const dialog = guest.getByRole("dialog", { name: "New post", exact: true });
      await dialog.getByRole("textbox", { name: "Post", exact: true }).fill("Three pubs with the smoke crew.");
      const posted = await contract(await action(guest, "/api/social/posts", "POST", () =>
        dialog.getByRole("button", { name: "Post", exact: true }).click()), 201, {
        post: { id: uuid, body: "Three pubs with the smoke crew.", moderationState: "approved" },
      });
      const read = await page.request.get(`/api/social/posts/${posted.post.id}`, {
        headers: { authorization: `Bearer ${hostAccount.accessToken}` },
      });
      await contract(read, 200, { post: { id: posted.post.id, body: posted.post.body } });
    });
    expect(errors).toEqual([]);
  } finally {
    await guestContext.close();
    await Promise.all([hostAccount.cleanup(), guestAccount.cleanup()]);
  }
});

test("public journey routes preserve refusal status and error shape", async ({ request }) => {
  const error = { error: expect.any(String), code: expect.any(String), retryable: expect.any(Boolean) };
  await contract(await request.get("/api/plans/not-a-plan"), 404, error);
  await contract(await request.post("/api/invite/not-an-invite/rsvp", { data: { status: "going" } }), 401, { ...error, code: "UNAUTHENTICATED" });
  // A Plan is saved with no account, so its save is refused for its own faults: no request key, or another site as the sender.
  await contract(await request.post("/api/plans", { data: {} }), 400, { ...error, code: "PLAN_IDEMPOTENCY_KEY_REQUIRED" });
  await contract(await request.post("/api/plans", { headers: { origin: "https://elsewhere.example" }, data: {} }), 403, { ...error, code: "FORBIDDEN" });
  // The seat of that Plan changes only what lib/planSeatAccount.server.ts names. A crew choice is not there.
  const saved = await contract(await request.post("/api/plans", {
    headers: { "idempotency-key": randomUUID() },
    data: { title: "No account night", startTime: new Date(Date.now() + 3 * 3_600_000).toISOString(), stops: [{ venueId: "venue-xjf3n0", venueName: "Arnos Arms" }] },
  }), 201, { plan: { plan: { id: uuid } }, role: "host", created: true });
  await contract(await request.post(`/api/plans/${saved.plan.plan.id}/usual-drink`, { data: { usualDrink: "beer" } }), 401, { ...error, code: "PLAN_ACCOUNT_REQUIRED" });
  await contract(await request.post(`/api/plans/${randomUUID()}/open-crew`, {
    headers: { "idempotency-key": randomUUID() }, data: {},
  }), 401, error);
  await contract(await request.post("/api/social/posts", { data: {} }), 401, error);
  await contract(await request.post("/api/messages", { data: { action: "send", handle: "smoke", other: "guest", body: "Hello" } }), 401, error);
  await contract(await request.post("/api/profiles/guest/follow", { data: { follower: "smoke" } }), 401, error);
  await contract(await request.get("/api/notifications?handle=smoke"), 403, { ...error, code: "FORBIDDEN" });
});
