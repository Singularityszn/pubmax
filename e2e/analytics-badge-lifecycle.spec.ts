import { expect, test, type Page, type Route } from "@playwright/test";
import type { BeforeSend } from "@vercel/analytics";
import type { BeforeSendMiddleware } from "@vercel/speed-insights";
import { writeFile } from "node:fs/promises";
import { installAuthDoubles, seedSignedIn } from "./helpers/authDoubles";
import { parsePosthogIngest } from "./helpers/posthogIngest";

type BadgeWindow = Window & typeof globalThis & { __badgeAborts: string[] };
type SdkWindow = Window & typeof globalThis & {
  vaq?: [string, unknown?][];
  siq?: [string, unknown?][];
};

const EVIDENCE = process.env.NM_EVIDENCE_DIR;
test.use({ serviceWorkers: "block" });

async function record(name: string, value: unknown) {
  if (EVIDENCE) await writeFile(`${EVIDENCE}/${name}.json`, JSON.stringify(value, null, 2));
}

async function shot(page: Page, name: string) {
  if (EVIDENCE) await page.screenshot({ path: `${EVIDENCE}/${name}.png`, fullPage: false });
}

// Loaded, then idle: every load-time effect has had its turn.
async function settled(page: Page) {
  await page.waitForLoadState("load");
  await page.evaluate(() => new Promise<void>((resolve) => requestIdleCallback(() => resolve())));
}

// Every analytics event that leaves the browser, with the time it was created:
// PostHog's `$time` (seconds) and a named event's `ts` (milliseconds).
type SentEvent = { sink: "posthog" | "named" | "fence"; name: string | null; createdAt: number | null };

async function watchAnalytics(page: Page): Promise<SentEvent[]> {
  const sent: SentEvent[] = [];
  page.on("request", (request) => {
    if (request.method() !== "POST") return;
    const path = new URL(request.url()).pathname;
    if (path.startsWith("/ingest/")) {
      for (const { event, properties } of parsePosthogIngest(request)) {
        sent.push({ sink: "posthog", name: event, createdAt: typeof properties.$time === "number" ? properties.$time * 1000 : null });
      }
    } else if (path === FENCE) {
      sent.push({ sink: "fence", name: null, createdAt: null });
    } else if (path === "/api/events") {
      const body = JSON.parse(request.postData() ?? "{}") as { name?: string; ts?: number };
      sent.push({ sink: "named", name: body.name ?? null, createdAt: typeof body.ts === "number" ? body.ts : null });
    }
  });
  await page.route("**/ingest/**", (route) => route.request().method() === "POST" ? route.fulfill({ json: { status: 1 } }) : route.continue());
  await page.route("**/api/events", (route) => route.fulfill({ status: 204, headers: { "x-analytics-delivery": "delivered" } }));
  await page.route(`**${FENCE}`, (route) => route.fulfill({ status: 204 }));
  return sent;
}

const FENCE = "/e2e-analytics-fence";

// PostHog sends its whole queue when the page hides. A request made straight
// after it marks the point by which anything queued has left.
async function flushAnalytics(page: Page, sent: SentEvent[]) {
  await page.evaluate((fence) => {
    window.dispatchEvent(new PageTransitionEvent("pagehide"));
    void fetch(fence, { method: "POST", keepalive: true });
  }, FENCE);
  await expect.poll(() => sent.some((event) => event.sink === "fence")).toBe(true);
}

async function focus(page: Page) {
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
}

const conversation = (unread: number) => ({ id: "c1", otherHandle: "karansznx", lastBody: "Meet at seven", lastAt: "2026-10-23T12:00:00Z", lastFromMe: false, unread });
type Pending = { route: Route; path: string };

async function badges(page: Page, start = "/today", initiallyHidden = false) {
  const auth = await installAuthDoubles(page);
  await seedSignedIn(page, "A");
  await auth.signedInAs("A");
  await page.addInitScript(() => {
    localStorage.setItem("pubmax_handle", "karan");
    localStorage.setItem("pubmax-tour-v1-done", "1");
    sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
    const original = window.fetch.bind(window);
    const w = window as BadgeWindow;
    w.__badgeAborts = [];
    window.fetch = (input, init) => {
      const path = typeof input === "string" ? input : input instanceof Request ? input.url : input.toString();
      if (/\/api\/(messages|notifications)\?/.test(path)) {
        init?.signal?.addEventListener("abort", () => w.__badgeAborts.push(path));
        // Model a response that still arrives after cancellation.
        return original(input, { ...init, signal: undefined });
      }
      return original(input, init);
    };
  });
  const requests: string[] = [];
  const pending: Pending[] = [];
  let hold = false;
  let count = 3;
  async function answer(route: Route, path: string, unread = count) {
    await route.fulfill({ json: path.startsWith("/api/messages") ? { conversations: [conversation(unread)] } : { notifications: [], unread } });
  }
  for (const pattern of ["**/api/messages?**", "**/api/notifications?**"]) {
    await page.route(pattern, async (route) => {
      const path = new URL(route.request().url()).pathname;
      requests.push(path);
      if (hold) pending.push({ route, path });
      else await answer(route, path);
    });
  }
  if (initiallyHidden) {
    await page.addInitScript(() => Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" }));
  }
  await page.goto(start);
  const messages = page.locator('a.siteNavBell[href="/messages"]');
  const activity = page.locator('a.siteNavBell[href="/activity"]');
  await expect(messages).toHaveAttribute("aria-label", initiallyHidden ? "Messages" : "Messages, 3 unread");
  await expect(activity).toHaveAttribute("aria-label", initiallyHidden ? "Activity" : "Activity: 3 unread");
  return { auth, messages, activity, requests, pending, setHold: (value: boolean) => { hold = value; }, setCount: (value: number) => { count = value; }, answer };
}

for (const width of [390, 1280]) {
  test(`consent withdrawal stops SDK route activity and rejects later measurements at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    const auth = await installAuthDoubles(page, { analyticsConsent: "pending" });
    await seedSignedIn(page, "A");
    await auth.signedInAs("A");
    await page.route("**/api/notifications?**", (route) => route.fulfill({ json: { unread: 0, notifications: [] } }));
    await page.route("**/api/messages?**", (route) => route.fulfill({ json: { conversations: [] } }));
    const scripts: string[] = [];
    await page.route("**/_vercel/**", async (route) => {
      scripts.push(new URL(route.request().url()).pathname);
      await route.fulfill({ contentType: "application/javascript", body: "/* isolated telemetry sink */" });
    });
    await page.addInitScript(() => localStorage.removeItem("pubmaxx:analytics-consent:v1"));
    const sent = await watchAnalytics(page);
    await page.goto("/u/you");
    // The account hub mounts only after the document is complete (ProfilePageClient).
    await page.waitForLoadState("load");
    const settings = page.locator("#analytics-settings");
    // Cookieless usage counts are on until the person turns them off (#4191, ADR 0009).
    const toggle = settings.getByRole("switch", { name: "Usage analytics", exact: true });
    await expect(toggle).toHaveAttribute("aria-checked", "true");
    if (process.env.VERCEL !== "1") {
      const sdkState = () => page.evaluate(() => {
        const w = window as SdkWindow;
        return {
          analyticsCommands: (w.vaq ?? []).length,
          speedCommands: (w.siq ?? []).length,
          scripts: document.querySelectorAll('script[src*="/_vercel/"]').length,
        };
      });
      // Off Vercel the SDKs never load, whatever the choice.
      await settled(page);
      const before = await sdkState();
      expect(before).toEqual({ analyticsCommands: 0, speedCommands: 0, scripts: 0 });
      expect(scripts).toEqual([]);
      // The sinks that run off Vercel are live while the switch is on.
      await expect.poll(() => sent.some((event) => event.sink === "posthog" && event.name === "$pageview")).toBe(true);
      await expect.poll(() => sent.some((event) => event.sink === "named")).toBe(true);
      await shot(page, `consent-allowed-local-${width}`);
      const offAt = await page.evaluate(() => Date.now());
      await toggle.click();
      await expect(toggle).toHaveAttribute("aria-checked", "false");
      await expect(settings.getByRole("status")).toContainText("Usage analytics off.");
      expect(await sdkState()).toEqual({ analyticsCommands: 0, speedCommands: 0, scripts: 0 });
      await shot(page, `consent-withdrawn-local-${width}`);
      await page.locator('a[href="/privacy"]').first().click();
      await expect(page).toHaveURL(/\/privacy$/);
      await settled(page);
      const after = await sdkState();
      expect(after).toEqual({ analyticsCommands: 0, speedCommands: 0, scripts: 0 });
      expect(scripts).toEqual([]);
      // A batch made before the click may still finish (ADR 0009). Nothing made after it leaves.
      await flushAnalytics(page, sent);
      const events = sent.filter((event) => event.sink !== "fence");
      expect(events.filter((event) => event.createdAt === null)).toEqual([]);
      expect(events.filter((event) => event.createdAt! > offAt)).toEqual([]);
      await record(`consent-lifecycle-local-${width}`, { scripts, before, after, offAt, sent });
      return;
    }
    await expect.poll(() => scripts.length).toBe(2);
    const measurement = () => page.evaluate(() => {
      const w = window as SdkWindow;
      const analytics = w.vaq?.filter((entry) => entry[0] === "beforeSend").at(-1)?.[1];
      const speed = w.siq?.filter((entry) => entry[0] === "beforeSend").at(-1)?.[1];
      if (typeof analytics !== "function" || typeof speed !== "function") {
        throw new Error("Both SDK beforeSend callbacks must be registered.");
      }
      return { analytics: (analytics as BeforeSend)({ type: "pageview", url: location.href }), speed: (speed as BeforeSendMiddleware)({ type: "vital", url: location.href, route: location.pathname }) };
    });
    const privateRoute = await measurement();
    expect(privateRoute).toEqual({ analytics: null, speed: null });
    await page.locator('a[href="/privacy"]').first().click();
    await expect(page).toHaveURL(/\/privacy$/);
    const allowed = await measurement();
    expect(allowed).toEqual({
      analytics: { type: "pageview", url: page.url() },
      speed: { type: "vital", url: page.url(), route: "/privacy" },
    });
    await shot(page, `consent-allowed-${width}`);
    await page.goBack();
    await expect(page).toHaveURL(/\/u\/you$/);
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-checked", "false");
    expect(await measurement()).toEqual({ analytics: null, speed: null });
    const sdkState = () => page.evaluate(() => ({
      pageviews: (window as SdkWindow).vaq?.filter((entry) => entry[0] === "pageview").length ?? 0,
      speedRoute: document.querySelector<HTMLScriptElement>('script[src*="speed-insights/script"]')?.dataset.route,
    }));
    const before = await sdkState();
    expect(before.pageviews).toBeGreaterThan(0);
    expect(before.speedRoute).toBe("/u/[handle]");
    await shot(page, `consent-withdrawn-${width}`);
    await page.locator('a[href="/privacy"]').first().click();
    await expect(page).toHaveURL(/\/privacy$/);
    await settled(page);
    expect(await measurement()).toEqual({ analytics: null, speed: null });
    expect(await sdkState()).toEqual(before);
    expect(scripts).toHaveLength(2);
    await record(`consent-lifecycle-${width}`, { scripts, privateRoute, allowed, denied: await measurement(), before, after: await sdkState() });
  });
}

test("signing out cancels pending badge reads and prevents signed-out polling", async ({ page }) => {
  await page.clock.install();
  const state = await badges(page);
  state.setHold(true);
  // The bell refreshes on focus only a quarter poll after its last read (lib/visiblePolling.ts).
  await page.clock.runFor(15_000);
  await focus(page);
  await expect.poll(() => state.pending.length).toBe(2);
  await state.auth.signedInAs(null);
  await page.getByRole("button", { name: /Account options/ }).first().click();
  await page.locator(".authAccountMenu").getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(state.messages).toHaveCount(0);
  await expect(state.activity).toHaveCount(0);
  for (const item of state.pending) await state.answer(item.route, item.path, 99);
  const count = state.requests.length;
  await focus(page);
  await page.clock.runFor(180_000);
  expect(state.requests.length).toBe(count);
  await expect(state.messages).toHaveCount(0);
  await expect(state.activity).toHaveCount(0);
  await shot(page, "badges-signed-out");
  await record("badge-signout", { requests: state.requests, aborts: await page.evaluate(() => (window as BadgeWindow).__badgeAborts), finalBadgeCount: await page.locator("a.siteNavBell").count() });
});
