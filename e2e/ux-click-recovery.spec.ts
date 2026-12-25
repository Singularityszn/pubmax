import { expect, test } from "@playwright/test";

import {
  ACCOUNTS,
  accessJwt,
  installAuthDoubles,
  expectBothAccountsRemembered,
  readDeviceIdentity,
  seedSignedIn,
} from "./helpers/authDoubles";

for (const [width, theme] of [[390, "light"], [1440, "dark"]] as const) {
  test(`${width}px ${theme}: a refused follow explains the wait and recovers without duplicate writes`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.addInitScript((value) => localStorage.setItem("pubmax-theme", value), theme);
    const auth = await installAuthDoubles(page);
    await page.route("**/api/profiles/uxfriend*", (route) => route.fulfill({ json: {
      profile: { id: "00000000-0000-4000-8000-000000000099", handle: "uxfriend", displayName: "UX Friend", visibility: "public" },
      projection: "full", counts: { followers: 0, following: 0 }, viewerFollowing: false, followsViewer: false,
    } }));
    let writes = 0;
    let release: () => void = () => {};
    const pending = new Promise<void>((resolve) => { release = resolve; });
    await page.route("**/api/profiles/uxfriend/follow", async (route) => {
      writes += 1;
      if (writes === 1) {
        await pending;
        await route.fulfill({ status: 429, headers: { "Retry-After": "2" }, json: {
          error: "Too Many Requests", code: "RATE_LIMITED", retryable: true,
        } });
      } else {
        await route.fulfill({ json: { following: true, counts: { followers: 1, following: 0 } } });
      }
    });
    await page.goto("/today");
    await auth.signedInAs("A");
    await page.goto("/u/uxfriend");
    const follow = page.locator(".profileFollow button");
    await expect(follow).toHaveText("Follow");
    await follow.click();
    try {
      await expect(follow).toHaveText("Adding…");
      await expect(follow).toBeDisabled();
    } finally {
      release();
    }
    await expect(page.locator(".followError")).toHaveText("Please wait a moment before trying again.");
    await expect(follow).toHaveAttribute("aria-pressed", "false");
    await expect(follow).toBeDisabled();
    expect(writes).toBe(1);
    await expect(follow).toBeEnabled();
    await follow.click();
    await expect(follow).toHaveText("Following");
    await expect(follow).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator(".followError")).toHaveCount(0);
    await expect(page.getByRole("link", { name: /^Followers: 1\./ })).toBeVisible();
    expect(writes).toBe(2);
  });
}

// This fixture uses the app's own persisted session shape. It is written only
// after leaving the map, so a stale saved Pints session competes with the
// explicit Wine return URL rather than changing the visible map first.

for (const width of [390, 1440]) {
  test(`${width}px: mounted account switching hides old badges during a failed refresh`, async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width, height: 900 });
    const auth = await installAuthDoubles(page);
    let holdFirstAccount = false;
    let pendingReads = 0;
    let refusedReads = 0;
    let release: () => void = () => {};
    const pending = new Promise<void>((resolve) => { release = resolve; });
    await page.route((url) => url.pathname === "/api/messages" || url.pathname === "/api/notifications", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const bearer = request.headers().authorization;
      const account = Object.entries(ACCOUNTS).find(([key, value]) =>
        bearer === `Bearer pubmaxx-e2e-access-token-${key}` || bearer === `Bearer ${accessJwt(value)}`,
      )?.[1];
      if (!account || url.searchParams.get("handle") !== account.handle) {
        await route.fulfill({ status: 403, json: { error: "This account does not own that handle." } });
        return;
      }
      if (holdFirstAccount && account.id === ACCOUNTS.A.id) {
        pendingReads += 1;
        await pending;
        await route.fulfill({ status: 503, json: { error: "Unavailable", retryable: true } });
        refusedReads += 1;
        return;
      }
      await route.fulfill({ json: url.pathname === "/api/messages"
        ? { conversations: [{ unread: account.id === ACCOUNTS.B.id ? 5 : 0 }] }
        : { unread: account.id === ACCOUNTS.B.id ? 7 : 0 } });
    });
    await seedSignedIn(page, "A");
    await page.goto("/places");
    await expect.poll(async () => (await readDeviceIdentity(page)).handle).toBe(ACCOUNTS.A.handle);
    await auth.signedInAs("B");
    // A phone's top bar wears the face, a link to You; the account menu that
    // switches in place is the same slot on the person's own page.
    const home = width <= 640 ? `/u/${ACCOUNTS.B.handle}` : "/places";
    await page.goto(home);
    await expect.poll(async () => (await readDeviceIdentity(page)).handle).toBe(ACCOUNTS.B.handle);
    await expectBothAccountsRemembered(page);
    await expect(page.getByRole("link", { name: "Messages, 5 unread", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "Activity: 7 unread", exact: true })).toBeVisible();
    const marker = await page.evaluate(() => {
      const value = crypto.randomUUID();
      document.documentElement.dataset.uxDocument = value;
      return value;
    });
    holdFirstAccount = true;
    await page.getByRole("button", { name: /Account options/ }).first().click();
    await page.getByRole("button", { name: "Switch account", exact: true }).click();
    await page.locator(".authSwitcherRow").filter({ hasText: `@${ACCOUNTS.A.handle}` }).click();
    try {
      await expect.poll(() => pendingReads).toBeGreaterThanOrEqual(2);
      await expect(page.getByRole("link", { name: "Messages", exact: true })).toBeVisible();
      await expect(page.getByRole("link", { name: "Activity", exact: true })).toBeVisible();
      await expect(page.getByRole("link", { name: /(?:5|7) unread/ })).toHaveCount(0);
      await expect(page.locator("html")).toHaveAttribute("data-ux-document", marker);
    } finally {
      release();
    }
    await expect.poll(() => refusedReads).toBeGreaterThanOrEqual(2);
    await expect(page.getByRole("link", { name: "Messages", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "Activity", exact: true })).toBeVisible();
    expect(new URL(page.url()).pathname).toBe(home);
  });
}
