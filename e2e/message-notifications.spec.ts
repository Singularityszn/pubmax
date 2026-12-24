import { expect, test, type Page } from "@playwright/test";

import { openHeaderThemeControl } from "./helpers/headerThemeControl";
import { ACCOUNTS, AUTH_STORAGE_KEY, accessJwt, installAuthDoubles, readDeviceAccounts, seedSignedIn as seedFixtureSignedIn, switchRememberedAccount } from "./helpers/authDoubles";
import { expectLayoutSettled } from "./helpers/layoutSettled";
import { storeThemeChoice } from "./helpers/themeClock";

const THREAD = "11111111-1111-4111-8111-111111111111";

async function seedSignedIn(page: Page, account: "A" | "B"): Promise<void> {
  await seedFixtureSignedIn(page, account);
  await page.reload();
  await expect(page.getByRole("button", { name: `Account options for ${ACCOUNTS[account].name}`, exact: true })).toBeVisible();
}

async function pushRuntime(page: Page, legacy = false): Promise<void> {
  await page.addInitScript((legacy) => {
    let requests = 0;
    let closed = 0;
    let unsubscribed = 0;
    class Permission {
      static permission = "default";
      static async requestPermission() { requests++; Permission.permission = "granted"; return "granted"; }
    }
    Object.defineProperty(window, "Notification", { configurable: true, value: Permission });
    Object.defineProperty(window, "PushManager", { configurable: true, value: class {} });
    const events = new EventTarget();
    const subscription = { unsubscribe: async () => { unsubscribed++; return true; }, toJSON: () => ({ endpoint: "https://web.push.apple.com/message-e2e", keys: { p256dh: "e2ePublicKey_material", auth: "e2eAuthKey_material" } }) };
    const registration = {
      active: { scriptURL: `${location.origin}/sw.js${legacy ? "" : "?message-previews=1"}`, postMessage(_data: unknown, ports: MessagePort[]) { ports[0].postMessage({ ok: true }); } },
      pushManager: { getSubscription: async () => (window as unknown as { __hangMessageSubscription?: boolean }).__hangMessageSubscription ? new Promise(() => {}) : subscription, subscribe: async () => subscription },
      getNotifications: async () => (window as unknown as { __hangMessageTray?: boolean }).__hangMessageTray ? new Promise(() => {}) : [{ data: { recipientId: "previous-account" }, close() { closed++; } }],
    };
    Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: {
      addEventListener: events.addEventListener.bind(events), removeEventListener: events.removeEventListener.bind(events),
      getRegistration: async () => (window as unknown as { __hangMessageRegistration?: boolean }).__hangMessageRegistration ? new Promise(() => {}) : registration, register: async () => registration, ready: Promise.resolve(registration),
    } });
    Object.defineProperty(window, "__permissionRequests", { get: () => requests });
    Object.defineProperty(window, "__unsubscribedPush", { get: () => unsubscribed });
    Object.defineProperty(window, "__closedNotifications", { get: () => closed });
    Object.defineProperty(window, "__receiveMessage", { value: (recipientId: string) => events.dispatchEvent(new MessageEvent("message", { data: { type: "pubmax:message-arrival", recipientId } })) });
    Object.defineProperty(navigator, "standalone", { configurable: true, value: true });
  }, legacy);
}

test("a recipient can choose message alerts without enabling public broadcasts", async ({ page, browserName }, testInfo) => {
  await storeThemeChoice(page, "light");
  await page.emulateMedia({ reducedMotion: "reduce" });
  const auth = await installAuthDoubles(page);
  await pushRuntime(page);
  await seedSignedIn(page, "B");
  await auth.signedInAs("B");
  await page.goto("about:blank");
  await page.route("**/api/messages?**", (route) => route.fulfill({ json: {
    conversations: [{
      id: THREAD,
      otherHandle: ACCOUNTS.A.handle,
      lastBody: "Meet at the Lamb at seven?",
      lastAt: new Date().toISOString(),
      lastFromMe: false,
      unread: 1,
    }],
  } }));
  let preferences = { enabled: false, preview: false, muted: false, registered: false };
  const actions: string[] = [];
  let stallNextSave = false;
  let loseBindingOnSave = false;
  await page.route("**/api/message-notifications**", async (route) => {
    if (route.request().method() === "POST") {
      const body = route.request().postDataJSON();
      actions.push(body.action);
      if (body.action === "preferences" && stallNextSave) { stallNextSave = false; if (loseBindingOnSave) preferences.registered = false; return; }
      if (body.action === "subscribe") preferences.registered = true;
      if (body.action === "preferences") preferences = { ...preferences, enabled: body.enabled, preview: body.preview };
      await route.fulfill({ json: { ok: true, bound: true, sessionId: "22222222-2222-4222-8222-222222222222" } });
    } else await route.fulfill({ json: preferences });
  });
  await page.route("**/api/push-tokens", () => { throw new Error("Message consent must not register public broadcasts"); });
  await page.goto("/messages");
  const conversation = page.getByRole("link", { name: /Meet at the Lamb/ });
  await expect(conversation).toBeVisible();
  for (const width of [390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expectLayoutSettled(conversation);
    await page.screenshot({ path: testInfo.outputPath(`recipient-${width}.png`), fullPage: true });
  }
  await expect(page.getByRole("button", { name: "Message notifications", exact: true })).toBeVisible();
  await page.setViewportSize({ width: testInfo.project.name.includes("iphone") ? 390 : 1440, height: 900 });
  await page.getByRole("button", { name: "Message notifications", exact: true }).click();
  await expect(page.getByRole("button", { name: "Turn on message alerts", exact: true })).toBeEnabled();
  expect(await page.evaluate(() => (window as unknown as { __permissionRequests: number }).__permissionRequests)).toBe(0);
  await page.screenshot({ path: testInfo.outputPath("permission-before-tap.png"), fullPage: true });
  await page.getByRole("button", { name: "Turn on message alerts", exact: true }).click();
  await expect(page.getByRole("button", { name: "Turn off alerts on all devices", exact: true })).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __permissionRequests: number }).__permissionRequests)).toBe(1);
  expect(actions).toEqual(["restore", "subscribe", "preferences"]);
  expect(preferences.preview).toBe(false);
  await page.getByRole("checkbox", { name: /Show the sender/ }).check();
  await expect.poll(() => preferences.preview).toBe(true);
  await page.screenshot({ path: testInfo.outputPath("permission-enabled.png"), fullPage: true });
  for (const theme of ["light", "dark"] as const) {
    if (await page.locator("html").getAttribute("data-theme") !== theme) {
      await (await openHeaderThemeControl(page)).click();
      await expect(page.getByRole("region", { name: "Message alerts", exact: true })).toHaveCount(0);
      await page.getByRole("button", { name: "Message notifications", exact: true }).click();
      await expect(page.getByRole("region", { name: "Message alerts", exact: true })).toHaveAttribute("aria-busy", "false");
    }
    for (const width of [390, 768, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      const panel = page.getByRole("region", { name: "Message alerts", exact: true });
      await expect(panel).toBeVisible();
      await expect.poll(() => panel.evaluate((element) => {
        const bounds = element.getBoundingClientRect();
        return bounds.left >= 0 && bounds.right <= innerWidth;
      })).toBe(true);
      await page.screenshot({ path: testInfo.outputPath(`alerts-${theme}-${width}.png`), scale: "css" });
    }
  }
  const preview = page.getByRole("checkbox", { name: /Show the sender/ });
  stallNextSave = true;
  await preview.focus();
  await expect(preview).toBeFocused();
  await preview.press("Space");
  await expect(page.getByRole("region", { name: "Message alerts", exact: true })).toHaveAttribute("aria-busy", "true");
  await expect(page.getByText("Could not confirm your change. Check the setting and try again.", { exact: true })).toBeVisible();
  await expect(preview).toBeChecked();
  await expect(preview).toBeFocused();
  await page.screenshot({ path: testInfo.outputPath("stalled-save-recovered.png"), scale: "css" });
  await preview.uncheck();
  await expect.poll(() => preferences.preview).toBe(false);
  await expect(page.getByRole("region", { name: "Message alerts", exact: true })).toHaveAttribute("aria-busy", "false");
  const disable = page.getByRole("button", { name: "Turn off alerts on all devices", exact: true });
  await disable.focus();
  await disable.press(browserName === "webkit" ? "Alt+Tab" : "Tab");
  await expect(preview).toBeFocused();
  preferences.registered = false;
  await page.getByRole("button", { name: "Message notifications", exact: true }).click();
  await page.getByRole("button", { name: "Message notifications", exact: true }).click();
  const activate = page.getByRole("button", { name: "Turn on alerts on this device", exact: true });
  await expect(activate).toBeVisible();
  stallNextSave = true;
  loseBindingOnSave = true;
  await activate.click();
  await expect(page.getByText("Could not confirm your change. Check the setting and try again.", { exact: true })).toBeVisible();
  await expect(activate).toBeVisible();
  expect(preferences.registered).toBe(false);
  await page.screenshot({ path: testInfo.outputPath("device-activation-not-confirmed.png"), scale: "css" });
  await disable.click();
  await expect.poll(() => preferences.enabled).toBe(false);
});

for (const stall of ["none", "registration", "tray"] as const) {
test(`account switching and sign-out recover with ${stall} access`, async ({ page }, testInfo) => {
  await pushRuntime(page);
  const auth = await installAuthDoubles(page);
  let owner = "";
  let releases = 0;
  let offlineDetach = false;
  await page.route("**/api/message-notifications**", async (route) => {
    const request = route.request();
    if (request.method() === "DELETE" && offlineDetach) { await route.abort("internetdisconnected"); return; }
    if (request.method() === "DELETE") { owner = ""; releases++; await route.fulfill({ json: { ok: true, bound: true, sessionId: "22222222-2222-4222-8222-222222222222" } }); return; }
    const bearer = request.headers().authorization ?? "";
    const who = bearer.includes("access-token-A") || (bearer.split(".")[1] && JSON.parse(Buffer.from(bearer.split(".")[1], "base64url").toString()).sub === ACCOUNTS.A.id) ? "A" : "B";
    if (request.method() === "POST") { if (["subscribe", "restore"].includes(request.postDataJSON().action)) owner = who; await route.fulfill({ json: { ok: true, bound: true, sessionId: who === "A" ? "11111111-1111-4111-8111-111111111111" : "22222222-2222-4222-8222-222222222222" } }); }
    else await route.fulfill({ json: { enabled: true, preview: false, muted: false } });
  });
  await page.route("**/api/messages?**", (route) => route.fulfill({ json: { conversations: [] } }));
  await seedSignedIn(page, "A");
  await page.goto("/messages");
  await expect.poll(() => owner).toBe("A");
  await auth.signedInAs("B");
  await page.goto("/messages");
  await expect.poll(() => owner).toBe("B");
  await switchRememberedAccount(page, "B", "A");
  await expect.poll(() => owner).toBe("A");
  await page.screenshot({ path: testInfo.outputPath("returned-to-account-a.png"), scale: "css" });
  offlineDetach = true;
  await page.evaluate(method => { Object.assign(window, { __hangMessageRegistration: method === "registration", __hangMessageTray: method === "tray" }); }, stall);
  await page.getByRole("button", { name: "Sign out of @karan", exact: true }).click();
  await expect(page.getByRole("button", { name: /Account options for Karan M/ })).toBeVisible();
  await page.evaluate(() => { Object.assign(window, { __hangMessageRegistration: false }); });
  expect(await page.evaluate(() => (window as unknown as { __unsubscribedPush: number }).__unsubscribedPush)).toBe(0);
  await expect.poll(() => owner).toBe("B");
  await page.evaluate(() => { Object.assign(window, { __hangMessageTray: false }); });
  await page.screenshot({ path: testInfo.outputPath("offline-sign-out-completed.png") });
  await page.getByRole("button", { name: /Account options for Karan M/ }).click();
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page.getByRole("button", { name: "Sign in", exact: true }).or(page.getByRole("link", { name: "Sign in", exact: true })).first()).toBeVisible();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("pubmax:pending-message-detach") ?? "[]").length)).toBeGreaterThan(0);
  expect(await page.evaluate(() => (window as unknown as { __unsubscribedPush: number }).__unsubscribedPush)).toBe(0);
  await page.screenshot({ path: testInfo.outputPath("offline-all-accounts-signed-out.png") });
  await auth.signedInAs(null);
  offlineDetach = false;
  await page.reload();
  await expect.poll(() => owner).toBe("");
  await auth.signedInAs("B");
  await page.goto("/messages");
  await expect.poll(() => owner).toBe("B");
  expect(releases).toBeGreaterThanOrEqual(2);
  // The sign-in refresh can replace the document after the first restore, also
  // during a read. Wait for the last document to close the old account's notice.
  await expect(async () => {
    expect(await page.evaluate(() =>
      (window as unknown as { __closedNotifications: number }).__closedNotifications,
    )).toBeGreaterThan(0);
  }).toPass();
  await page.screenshot({ path: testInfo.outputPath("account-a-signed-out.png"), scale: "css" });
});
}

test("slow detach still closes private notices on a final sign-out", async ({ page }, testInfo) => {
  await pushRuntime(page, true);
  const auth = await installAuthDoubles(page);
  await seedSignedIn(page, "A");
  await auth.signedInAs("A");
  let bound = false;
  await page.route("**/api/messages?**", route => route.fulfill({ json: { conversations: [] } }));
  await page.route("**/api/message-notifications**", async route => {
    if (route.request().method() === "DELETE") return;
    if (route.request().method() === "POST") bound = true;
    await route.fulfill({ json: { enabled: true, preview: true, muted: false, bound: true, sessionId: "11111111-1111-4111-8111-111111111111" } });
  });
  await page.goto("/messages");
  await expect.poll(() => bound).toBe(true);
  const closedBefore = await page.evaluate(() => (window as unknown as { __closedNotifications: number }).__closedNotifications);
  await page.getByRole("button", { name: "Account options for Karan", exact: true }).click();
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page.getByRole("button", { name: "Sign in", exact: true }).or(page.getByRole("link", { name: "Sign in", exact: true })).first()).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __closedNotifications: number }).__closedNotifications)).toBeGreaterThan(closedBefore);
  expect(await page.evaluate(() => (window as unknown as { __unsubscribedPush: number }).__unsubscribedPush)).toBe(0);
  await page.screenshot({ path: testInfo.outputPath("slow-detach-notices-closed.png"), scale: "css" });
});

test("iPhone setup explains installation and requires a tap before permission", async ({ page }, testInfo) => {
  await pushRuntime(page);
  await page.addInitScript(() => {
    const mode = sessionStorage.getItem("message-install-mode") ?? "browser";
    if (mode === "browser") {
      delete (window as unknown as { PushManager?: unknown }).PushManager;
      Object.defineProperty(navigator, "standalone", { configurable: true, value: false });
    }
    if (mode === "blocked") Object.defineProperty(Notification, "permission", { configurable: true, value: "denied" });
  });
  const auth = await installAuthDoubles(page);
  await seedSignedIn(page, "B");
  await auth.signedInAs("B");
  await page.route("**/api/messages?**", (route) => route.fulfill({ json: { conversations: [] } }));
  await page.route("**/api/message-notifications**", (route) => route.fulfill({ json: { enabled: false, preview: false, muted: false, bound: route.request().method() === "POST" && route.request().postDataJSON().action === "subscribe", sessionId: "22222222-2222-4222-8222-222222222222" } }));
  await page.goto("/messages");
  await page.getByRole("button", { name: "Message notifications", exact: true }).click();
  await expect(page.getByText(/Add to Home Screen/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Turn on message alerts", exact: true })).toBeDisabled();
  expect(await page.evaluate(() => (window as unknown as { __permissionRequests: number }).__permissionRequests)).toBe(0);
  await page.screenshot({ path: testInfo.outputPath("iphone-before-install.png") });
  await page.evaluate(() => sessionStorage.setItem("message-install-mode", "installed"));
  await page.reload();
  await page.getByRole("button", { name: "Message notifications", exact: true }).click();
  const enable = page.getByRole("button", { name: "Turn on message alerts", exact: true });
  await expect(enable).toBeEnabled();
  expect(await page.evaluate(() => (window as unknown as { __permissionRequests: number }).__permissionRequests)).toBe(0);
  await enable.click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __permissionRequests: number }).__permissionRequests)).toBe(1);
  await page.screenshot({ path: testInfo.outputPath("iphone-installed-permission-tap.png") });
  await page.evaluate(() => sessionStorage.setItem("message-install-mode", "blocked"));
  await page.reload();
  await page.getByRole("button", { name: "Message notifications", exact: true }).click();
  await expect(page.getByText(/Notifications are blocked/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Turn on message alerts", exact: true })).toBeDisabled();
  expect(await page.evaluate(() => (window as unknown as { __permissionRequests: number }).__permissionRequests)).toBe(0);
  await page.screenshot({ path: testInfo.outputPath("iphone-denied-permission.png") });
});

test("a failed account switch restores presence in the same mounted thread", async ({ page }, testInfo) => {
  await pushRuntime(page);
  const auth = await installAuthDoubles(page);
  await page.addInitScript(({ key, tokens }) => {
    const saved = localStorage.getItem(key);
    if (!saved) return;
    const session = JSON.parse(saved);
    const bearer = tokens[session.user.id as keyof typeof tokens];
    if (bearer) localStorage.setItem(key, JSON.stringify({ ...session, access_token: bearer }));
  }, { key: AUTH_STORAGE_KEY, tokens: { [ACCOUNTS.A.id]: accessJwt(ACCOUNTS.A), [ACCOUNTS.B.id]: accessJwt(ACCOUNTS.B) } });
  const actions: Record<string, unknown>[] = [];
  await page.route("**/api/messages?**", route => route.fulfill({ json: { conversations: [] } }));
  await page.route(`**/api/messages/${THREAD}**`, route => route.fulfill({ json: { messages: [] } }));
  await page.route("**/api/message-notifications**", route => {
    const body = route.request().method() === "POST" ? route.request().postDataJSON() : {};
    actions.push(body);
    const who = (route.request().headers().authorization ?? "").includes(accessJwt(ACCOUNTS.A)) ? "A" : "B";
    const sessionId = who === "A" ? "11111111-1111-4111-8111-111111111111" : "22222222-2222-4222-8222-222222222222";
    return route.fulfill({ json: body.action === "presence-start" ? { activityId: actions.length } : body.action === "presence" ? { ok: true, applied: true } : { ok: true, enabled: true, preview: false, muted: false, bound: true, sessionId } });
  });
  await seedSignedIn(page, "A");
  // The row is found by handle, which lands after the session. Signing B in first would abort A's handle read.
  await expect.poll(async () => (await readDeviceAccounts(page)).find(row => row.userId === ACCOUNTS.A.id)?.handle).toBe(ACCOUNTS.A.handle);
  await seedSignedIn(page, "B");
  await auth.signedInAs("B");
  await page.goto(`/messages/${THREAD}`);
  await expect.poll(() => actions.some(action => action.action === "presence" && action.conversationId === THREAD)).toBe(true);
  // The loading placeholder is also a .threadMessages list. Mark the real thread.
  await expect(page.getByText("Nothing here yet.", { exact: true })).toBeVisible();
  await page.locator(".threadMessages").evaluate(element => element.setAttribute("data-presence-mount", "original"));
  await page.route("https://pubmaxx-e2e.supabase.co/auth/v1/token?**", async route => {
    if (route.request().postDataJSON().refresh_token === ACCOUNTS.A.refreshToken) await route.fulfill({ status: 503, headers: { "access-control-allow-origin": "*" }, json: { message: "Synthetic account switch outage" } });
    else await route.fallback();
  });
  await page.getByRole("button", { name: "Account options for Karan M", exact: true }).click();
  await page.getByRole("button", { name: "Switch account", exact: true }).click();
  const before = actions.filter(action => action.action === "presence" && action.conversationId === THREAD).length;
  await page.locator(".authSwitcherRow").filter({ has: page.getByText("@karan", { exact: true }) }).click();
  await expect(page.getByText("We could not switch account just now. Try again in a moment.", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Account options for Karan M", exact: true })).toBeVisible();
  await expect.poll(() => actions.filter(action => action.action === "presence" && action.conversationId === THREAD).length).toBe(before + 1);
  await expect(page.locator(".threadMessages")).toHaveAttribute("data-presence-mount", "original");
  expect(actions.some(action => action.action === "presence" && action.conversationId === null)).toBe(true);
  await testInfo.attach("failed-switch-presence.json", { body: Buffer.from(JSON.stringify(actions.map(action => Object.fromEntries(Object.entries(action).filter(([key]) => key !== "token"))), null, 2)), contentType: "application/json" });
  await page.screenshot({ path: testInfo.outputPath("failed-switch-presence-restored.png"), scale: "css" });
});
