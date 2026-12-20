import { expect, test, type Page } from "@playwright/test";
import path from "node:path";

import { runnerShotDir } from "@/e2e/helpers/runnerShotDir";

test.use({ viewport: { width: 390, height: 844 } });

const SHOTS = runnerShotDir("pubmax-step-out-nudge");

const E2E_AUTH_USER_ID = "00000000-0000-4000-8000-000000000094";
const E2E_AUTH_STORAGE_KEY = "sb-pubmaxx-e2e-auth-token";

async function seedSignedInSession(page: Page): Promise<void> {
  await page.addInitScript(({ authStorageKey, userId }) => {
    try {
      localStorage.setItem("pubmax-tour-v1-done", "1");
      localStorage.setItem("pubmax:first-run-welcome:v1", "1");
      localStorage.setItem(
        authStorageKey,
        JSON.stringify({
          access_token: "pubmaxx-e2e-access-token",
          refresh_token: "pubmaxx-e2e-refresh-token",
          expires_at: Math.floor(Date.now() / 1000) + 86_400,
          expires_in: 86_400,
          token_type: "bearer",
          user: {
            id: userId,
            aud: "authenticated",
            role: "authenticated",
            email: "step-out-e2e@example.test",
            app_metadata: {},
            user_metadata: {},
            created_at: "2026-08-08T00:00:00.000Z",
          },
        }),
      );
    } catch {
      // Storage may be blocked.
    }
  }, {
    authStorageKey: E2E_AUTH_STORAGE_KEY,
    userId: E2E_AUTH_USER_ID,
  });
}

async function installPushRuntime(
  page: Page,
  initiallySubscribed = false,
): Promise<void> {
  await page.addInitScript(({ initiallySubscribed: isSubscribed }) => {
    const originalMatchMedia = window.matchMedia.bind(window);
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: (query: string) => query === "(display-mode: standalone)"
        ? {
            matches: true,
            media: query,
            onchange: null,
            addListener() {},
            removeListener() {},
            addEventListener() {},
            removeEventListener() {},
            dispatchEvent: () => false,
          }
        : originalMatchMedia(query),
    });

    class FakeNotification {
      static permission: NotificationPermission = "default";
      static async requestPermission(): Promise<NotificationPermission> {
        FakeNotification.permission = "granted";
        return "granted";
      }
    }
    Object.defineProperty(window, "Notification", { configurable: true, value: FakeNotification });
    Object.defineProperty(window, "PushManager", { configurable: true, value: class {} });

    const state = { active: isSubscribed, unsubscribeCalls: 0 };
    Object.defineProperty(window, "__stepOutPushE2EState", {
      configurable: true,
      value: state,
    });
    const subscription = {
      toJSON: () => ({
        endpoint: "https://updates.push.services.mozilla.com/wpush/v2/step-out-e2e",
        expirationTime: null,
        keys: {
          p256dh: "e2ePublicKey_material_step_out_nudge_xxxxxxxxxxxxxxxxxxxxxxxxxxx",
          auth: "e2eAuthKey_material_xx",
        },
      }),
      unsubscribe: async () => {
        state.active = false;
        state.unsubscribeCalls += 1;
        activeSubscription = null;
        return true;
      },
    };
    let activeSubscription = isSubscribed ? subscription : null;
    const registration = {
      addEventListener() {},
      pushManager: {
        getSubscription: async () => activeSubscription,
        subscribe: async () => {
          activeSubscription = subscription;
          state.active = true;
          return subscription;
        },
      },
    };
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: {
        ready: Promise.resolve(registration),
        register: async () => registration,
        // The Messages link listens for pushes on every page.
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      },
    });
  }, { initiallySubscribed });
}

type StepOutRouteState = {
  enabled: boolean;
  cheapPintEnabled: boolean;
  pushTokenMethods: string[];
  omitRetentionField: boolean;
};

async function installStepOutRoutes(
  page: Page,
  initialState: Partial<StepOutRouteState> = {},
): Promise<StepOutRouteState> {
  const state: StepOutRouteState = {
    enabled: false,
    cheapPintEnabled: false,
    pushTokenMethods: [],
    omitRetentionField: false,
    ...initialState,
  };
  await page.route("https://pubmaxx-e2e.supabase.co/**", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify({
        id: E2E_AUTH_USER_ID,
        aud: "authenticated",
        role: "authenticated",
        email: "step-out-e2e@example.test",
      }),
    });
  });
  await page.route("**/api/identity/onboarding", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ complete: true, handle: "step_out" }),
    });
  });
  await page.route("**/api/identity/handle/current", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ handle: "step_out" }),
    });
  });
  await page.route("**/api/push-tokens", async (route) => {
    // The Plan alerts preference reads its status on mount. Only a write changes this device's push.
    if (route.request().method() !== "GET") state.pushTokenMethods.push(route.request().method());
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ ok: true }),
    });
  });
  await page.route("**/api/cheap-pint-ping", async (route) => {
    const method = route.request().method();
    if (method === "GET") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          qualified: state.cheapPintEnabled,
          enabled: state.cheapPintEnabled,
          declined: false,
          sentAt: null,
          canPrompt: false,
          canSend: state.cheapPintEnabled,
          sendWindow: false,
        }),
      });
      return;
    }
    await route.fallback();
  });
  await page.route("**/api/step-out-nudge", async (route) => {
    const method = route.request().method();
    if (method === "GET") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          enabled: state.enabled,
          lastSentAt: null,
          canSend: state.enabled,
          maxPerWeek: 1,
          ...(state.omitRetentionField ? {} : { subscriptionRetained: state.cheapPintEnabled || state.enabled }),
        }),
      });
      return;
    }
    if (method === "POST") {
      const body = route.request().postDataJSON() as { enabled?: boolean; token?: string };
      expect(body.enabled).toBe(true);
      expect(typeof body.token).toBe("string");
      state.enabled = true;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          enabled: true,
          lastSentAt: null,
          canSend: true,
          maxPerWeek: 1,
          subscriptionRetained: true,
        }),
      });
      return;
    }
    if (method === "DELETE") {
      state.enabled = false;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          enabled: false,
          lastSentAt: null,
          canSend: false,
          maxPerWeek: 1,
          ...(state.omitRetentionField ? {} : { subscriptionRetained: state.cheapPintEnabled }),
        }),
      });
      return;
    }
    await route.fallback();
  });
  // The account hub sits on the person's own profile, so the handle and profile reads must answer.
  await page.route((url) => url.pathname === "/api/identity/handle/resolve", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ status: "live", currentHandle: "step_out", redirect: false }),
    });
  });
  await page.route((url) => url.pathname === "/api/profiles/step_out", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        profile: { id: E2E_AUTH_USER_ID, handle: "step_out", displayName: "Step Out",
          createdAt: "2026-08-01T12:00:00Z", updatedAt: "2026-08-01T12:00:00Z" },
        counts: { followers: 0, following: 0 }, socialLinks: [],
      }),
    });
  });
  // Soften noisy account hub fetches.
  for (const path of [
    "**/api/social-connections",
    "**/api/me/night-profile",
    "**/api/referrals/status",
    "**/api/me/pending-plan-recaps",
  ]) {
    await page.route(path, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({}),
      });
    });
  }
  return state;
}

test.describe("Step Out weekly nudge opt-in (390x844)", () => {
  test("preserves shared push after opt-in and withdrawal with cheap-pint off", async ({
    page,
  }) => {
    await seedSignedInSession(page);
    await installPushRuntime(page);
    const state = await installStepOutRoutes(page);

    await page.goto("/u/you#account-settings", { waitUntil: "domcontentloaded" });
    const panel = page.getByTestId("step-out-nudge-pref");
    await expect(panel).toBeVisible({ timeout: 20_000 });
    await expect(panel.getByRole("heading", { name: "Notifications" })).toBeVisible();
    await expect(page.getByText(/at most one push a week/i)).toBeVisible();
    // Installed/standalone runtime: iOS install note is hidden.
    await expect(page.getByTestId("step-out-ios-install-note")).toHaveCount(0);

    await page.screenshot({
      path: path.join(SHOTS, "step-out-nudge-opt-in-390.png"),
      fullPage: true,
    });

    const registration = page.waitForRequest(
      (request) => request.method() === "POST" && new URL(request.url()).pathname === "/api/push-tokens",
    );
    await panel.getByRole("button", { name: "Turn weekly nudge on" }).click();
    await expect(panel.getByText(/Weekly nudge on/i)).toBeVisible({ timeout: 10_000 });
    expect(state.enabled).toBe(true);
    const registrationRequest = await registration;
    expect(registrationRequest.postDataJSON()).toMatchObject({ platform: "web", token: expect.stringMatching(/^webpush:/) });
    expect((await registrationRequest.response())?.status()).toBe(200);

    await panel.getByRole("button", { name: "Turn weekly nudge off" }).click();
    await expect(panel.getByText(/Weekly nudge off/i)).toBeVisible({ timeout: 10_000 });
    expect(state.enabled).toBe(false);
    expect(state.pushTokenMethods).toEqual(["POST"]);
    await expect.poll(() => page.evaluate(() => (
      window as unknown as {
        __stepOutPushE2EState: { active: boolean; unsubscribeCalls: number };
      }
    ).__stepOutPushE2EState)).toEqual({ active: true, unsubscribeCalls: 0 });

    await page.screenshot({
      path: path.join(SHOTS, "step-out-nudge-withdrawn-390.png"),
      fullPage: true,
    });
  });

  test("keeps browser push active when cheap-pint alerts remain enabled", async ({
    page,
  }) => {
    await seedSignedInSession(page);
    await installPushRuntime(page, true);
    const state = await installStepOutRoutes(page, {
      enabled: true,
      cheapPintEnabled: true,
    });

    await page.goto("/u/you#account-settings", { waitUntil: "domcontentloaded" });
    const panel = page.getByTestId("step-out-nudge-pref");
    await expect(panel.getByRole("button", { name: "Turn weekly nudge off" })).toBeVisible({
      timeout: 20_000,
    });

    await panel.getByRole("button", { name: "Turn weekly nudge off" }).click();
    await expect(panel.getByText(/Weekly nudge off/i)).toBeVisible({ timeout: 10_000 });
    expect(state.enabled).toBe(false);
    expect(state.cheapPintEnabled).toBe(true);
    await expect.poll(() => page.evaluate(() => (
      window as unknown as {
        __stepOutPushE2EState: { active: boolean; unsubscribeCalls: number };
      }
    ).__stepOutPushE2EState)).toEqual({ active: true, unsubscribeCalls: 0 });
    expect(state.pushTokenMethods).toEqual([]);
  });

  test("keeps browser push active when the server omits retention status", async ({
    page,
  }) => {
    await seedSignedInSession(page);
    await installPushRuntime(page, true);
    const state = await installStepOutRoutes(page, {
      enabled: true,
      cheapPintEnabled: true,
      omitRetentionField: true,
    });

    await page.goto("/u/you#account-settings", { waitUntil: "domcontentloaded" });
    const panel = page.getByTestId("step-out-nudge-pref");
    await expect(panel.getByRole("button", { name: "Turn weekly nudge off" })).toBeVisible({
      timeout: 20_000,
    });

    await panel.getByRole("button", { name: "Turn weekly nudge off" }).click();
    await expect(panel.getByText(/Weekly nudge off/i)).toBeVisible({ timeout: 10_000 });
    expect(state.enabled).toBe(false);
    expect(state.cheapPintEnabled).toBe(true);
    await expect.poll(() => page.evaluate(() => (
      window as unknown as {
        __stepOutPushE2EState: { active: boolean; unsubscribeCalls: number };
      }
    ).__stepOutPushE2EState)).toEqual({ active: true, unsubscribeCalls: 0 });
    expect(state.pushTokenMethods).toEqual([]);
  });

  // Web push needs the Home Screen install on an iPhone or iPad and nowhere
  // else (#2051, lib/a2hsPrompt.ts webPushNeedsHomeScreenInstall). A browser
  // tab off iOS is not standalone either, and it must be offered the switch
  // with no iPhone instruction.
  test("offers Step Out with no Home Screen note in a browser tab off iOS", async ({ page }) => {
    await seedSignedInSession(page);
    await installStepOutRoutes(page);
    await page.goto("/u/you#account-settings", { waitUntil: "domcontentloaded" });
    const panel = page.getByTestId("step-out-nudge-pref");
    await expect(panel.getByRole("button", { name: "Turn weekly nudge on" })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("step-out-ios-install-note")).toHaveCount(0);
  });

  test.describe("on an iPhone Safari tab", () => {
    test.use({
      userAgent:
        "Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1",
    });

    test("documents Home Screen install when not standalone", async ({ page }) => {
      await seedSignedInSession(page);
      await installStepOutRoutes(page);
      await page.goto("/u/you#account-settings", { waitUntil: "domcontentloaded" });
      const panel = page.getByTestId("step-out-nudge-pref");
      await expect(panel.getByRole("button", { name: "Turn weekly nudge on" })).toBeVisible({ timeout: 20_000 });
      await expect(page.getByTestId("step-out-ios-install-note")).toBeVisible();
      await expect(
        page.getByText(/web push needs the Home Screen install/i),
      ).toBeVisible();
      await page.screenshot({
        path: path.join(SHOTS, "step-out-nudge-ios-note-390.png"),
        fullPage: true,
      });
    });
  });
});
