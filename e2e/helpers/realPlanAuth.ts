import { randomBytes, randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { expect, type BrowserContext, type Page, type Request, type Response } from "@playwright/test";

import { expectHydrated } from "./streamedPage";

export function planReadHeaders(accessToken: string, seat = "__pubmax_http_only_plan_session__") {
  return { authorization: `Bearer ${accessToken}`, "x-plan-seat": seat };
}

export function planWriteHeaders(accessToken: string, seat: string, ownClientIp: string) {
  return { ...planReadHeaders(accessToken, seat), "x-real-ip": ownClientIp };
}

/**
 * The Plan session read a signed-in page makes as its account. A read sent before
 * Supabase answers carries no account and can finish first, or be cancelled.
 */
export async function isSignedInPlanSessionRead(response: Response, planId: string): Promise<boolean> {
  return response.request().method() === "GET"
    && new URL(response.url()).pathname === `/api/plans/${planId}/session`
    && response.request().headers()["x-plan-seat"] !== undefined
    && await response.finished() === null;
}

// An open Plan page keeps calling Plan RPCs that lock the plan row, and an account
// deletion that meets one can fail. So each page stops calling the API, the server
// answers every call already sent, and only then does the page close and the
// accounts go. The app aborts some calls the server is still running, so its abort
// rejects at once in the page while the request stays out until the server answers.
const closePages: Array<() => Promise<void>> = [];
export async function closeAfterApiSettles(page: Page) {
  await page.addInitScript(() => {
    const send = window.fetch.bind(window);
    window.fetch = (input, init) => {
      const signal = init?.signal;
      if (!signal || signal.aborted || init.keepalive || input instanceof window.Request) return send(input, init);
      const { origin, pathname } = new URL(input, location.href);
      if (origin !== location.origin || !pathname.startsWith("/api/")) return send(input, init);
      const answer = send(input, { ...init, signal: undefined });
      return new Promise((resolve, reject) => {
        const stop = () => reject(signal.reason);
        signal.addEventListener("abort", stop, { once: true });
        answer.then(resolve, reject).finally(() => signal.removeEventListener("abort", stop));
      });
    };
  });
  const open = new Set<Request>();
  page.on("request", (request) => { if (new URL(request.url()).pathname.startsWith("/api/")) open.add(request); });
  page.on("response", (response) => open.delete(response.request()));
  page.on("requestfailed", (request) => open.delete(request));
  closePages.push(async () => {
    await page.route("**/api/**", (route) => route.abort());
    await expect.poll(() => open.size).toBe(0);
    await page.close();
  });
}

/** Call it before the accounts go. */
export async function closeSettledPages(): Promise<void> {
  for (const close of closePages.splice(0)) await close();
}

export async function expectRealPlanAccountReadCookie(context: BrowserContext): Promise<void> {
  await expect.poll(async () => (await context.cookies())
    .some((cookie) => cookie.name === "pubmax_session_read")).toBe(true);
}

export async function seedRealPlanHost(page: Page): Promise<{ userId: string; password: string; accessToken: string; cleanup: () => Promise<void>; signOut: () => Promise<void> }> {
  const url = process.env.PW_DISPOSABLE_SUPABASE_URL;
  const publicKey = process.env.PW_DISPOSABLE_PUBLISHABLE_KEY;
  const serviceKey = process.env.PW_DISPOSABLE_SERVICE_ROLE_KEY;
  if (process.env.PW_DISPOSABLE_PLAN_AUTH !== "1" || !url || !publicKey || !serviceKey ||
    new URL(url).protocol !== "http:" || new URL(url).hostname !== "127.0.0.1"
    || new URL(url).pathname !== "/" || new URL(url).username || new URL(url).password
    || new URL(url).search || new URL(url).hash) {
    throw new Error("Real Plan auth requires the disposable loopback runner.");
  }
  const options = { auth: { persistSession: false, autoRefreshToken: false } };
  const admin = createClient(url, serviceKey, options);
  const client = createClient(url, publicKey, options);
  const email = `plan-recovery-${randomBytes(12).toString("hex")}@example.test`;
  const password = randomBytes(32).toString("base64url");
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (created.error || !created.data.user) throw new Error("Disposable host creation failed.");
  const userId = created.data.user.id;
  const cleanup = async () => {
    const deleted = await admin.auth.admin.deleteUser(userId);
    if (deleted.error) throw new Error(`Disposable host cleanup failed (${deleted.error.status}/${deleted.error.code}: ${deleted.error.message}).`);
  };
  try {
    const signedIn = await client.auth.signInWithPassword({ email, password });
    if (signedIn.error || !signedIn.data.session) throw new Error("Disposable host sign-in failed.");
    const verified = await admin.auth.getUser(signedIn.data.session.access_token);
    if (verified.error || verified.data.user?.id !== userId) {
      throw new Error("GoTrue did not verify the disposable host token.");
    }
    const storageKey = `sb-${new URL(url).hostname.split(".")[0]}-auth-token`;
    await page.addInitScript(({ storageKey, session }) => {
      if (!sessionStorage.getItem("plan-real-auth-seeded")) {
        localStorage.setItem(storageKey, JSON.stringify(session));
        sessionStorage.setItem("plan-real-auth-seeded", "1");
      }
    }, { storageKey, session: signedIn.data.session });
    return {
      userId,
      password,
      accessToken: signedIn.data.session.access_token,
      cleanup,
      signOut: async () => {
        const result = await client.auth.signOut({ scope: "global" });
        if (result.error) throw new Error("Disposable host sign-out failed.");
        await page.evaluate(() => window.localStorage.clear());
        await page.context().clearCookies({ name: "pubmax_session_resume" });
      },
    };
  } catch (error) {
    await cleanup();
    throw error;
  }
}

export async function completeRealPlanHostOnboarding(page: Page, path = "/plan"): Promise<string> {
  await page.goto(path);
  await expect(page.getByRole("dialog", { name: "Choose your handle", exact: true }).getByText(/^Signed in as /)).toBeVisible();
  return claimPublicHandle(page);
}

export async function claimPublicHandle(page: Page): Promise<string> {
  const dialog = page.getByRole("dialog", { name: "Choose your handle", exact: true });
  await expect(dialog).toBeVisible();
  const handle = `plan_test_${randomBytes(6).toString("hex")}`;
  await dialog.getByRole("textbox", { name: "Your handle", exact: true }).fill(handle);
  await expect(dialog.getByText("Handle available.", { exact: true })).toBeVisible();
  const claimButton = dialog.getByRole("button", { name: "Claim handle", exact: true });
  await expect(claimButton).toBeEnabled();
  const [claimed] = await Promise.all([
    page.waitForResponse((response) => response.request().method() === "POST"
      && new URL(response.url()).pathname === "/api/identity/onboarding"),
    claimButton.click(),
  ]);
  expect(claimed.ok(), "the genuine account claims its public handle").toBe(true);
  await expect(dialog).toBeHidden();
  return handle;
}

/**
 * Signs in on the full /login page as a person does, with a handle and a password.
 * `seedRealPlanHost` puts a session in the browser and nobody signs in, so a
 * journey that keeps a guest's work through the sign-in needs this door.
 */
export async function signInRealAccount(page: Page, handle: string, password: string): Promise<void> {
  const signIn = page.getByRole("tab", { name: "Sign in", exact: true });
  await expectHydrated(signIn);
  await signIn.click();
  await page.getByTestId("e2e-login-toggle").click();
  await page.getByTestId("e2e-login-handle").fill(handle);
  await page.getByTestId("e2e-login-password").fill(password);
  await page.getByTestId("e2e-login-submit").click();
}

// Keep the first pint far enough ahead that phones show the full Plan before Night mode starts.
function futurePlanStart(): Date {
  return new Date(Date.now() + 6 * 60 * 60 * 1000);
}

// The context request skips the page route that adds the test's own client
// address, so the limited calls send it here.
export async function createReadyPlan(
  context: BrowserContext,
  ownClientIp: string,
  accessToken: string,
  title: string,
  stops: readonly { venueId: string; venueName: string }[],
) {
  await expectRealPlanAccountReadCookie(context);
  const api = context.request;
  const created = await api.post("/api/plans", {
    headers: { authorization: `Bearer ${accessToken}`, "idempotency-key": randomUUID(), "x-real-ip": ownClientIp },
    data: {
      title,
      startTime: futurePlanStart().toISOString(),
      creatorName: "Host",
      stops,
    },
  });
  expect(created.status()).toBe(201);
  const body = (await created.json()) as { memberToken: string; plan: { plan: { id: string } } };
  const planId = body.plan.plan.id;
  const ready = await api.patch(`/api/plans/${planId}`, {
    headers: planWriteHeaders(accessToken, body.memberToken, ownClientIp),
    data: {
      status: "ready",
      context: {
        nightArea: "clapham",
        daypart: "evening",
        partyType: "friends",
        groupSize: 3,
        stopCount: stops.length,
        budget: "value",
      },
    },
  });
  expect(ready.ok()).toBeTruthy();
  const session = await api.get(`/api/plans/${planId}/session`, { headers: planReadHeaders(accessToken) });
  expect(session.status()).toBe(200);
  expect(await session.json()).toMatchObject({ active: true, role: "host" });
  return { planId, memberToken: body.memberToken };
}

// Resume persistence uses keepalive. Await the server acknowledgement before closing its page.
export function trackRealPlanSessionPersistence(page: Page): () => Promise<void> {
  const pending = new Set<Promise<void>>();
  page.on("request", (request: Request) => {
    if (request.method() !== "POST" || new URL(request.url()).pathname !== "/api/auth/session") return;
    const completed = (async () => {
      const response = await request.response();
      expect(response, "the genuine session persistence receives a response").not.toBeNull();
      expect(response!.ok(), "the genuine session persistence succeeds").toBe(true);
    })();
    pending.add(completed);
    void completed.then(() => pending.delete(completed), () => undefined);
  });
  return async () => {
    await Promise.all([...pending]);
    expect(pending.size, "no session persistence write remains before navigation or account cleanup").toBe(0);
  };
}
