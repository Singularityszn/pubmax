import { expect, test, type Page, type TestInfo } from "@playwright/test";

import { ACCOUNTS, installAuthDoubles, readDeviceIdentity, seedSignedIn } from "./helpers/authDoubles";
import { storeThemeChoice } from "./helpers/themeClock";
import { capturePage } from "./helpers/paintedFrame";

// F14 is the oracle: a failed read is not a missing handle, Retry needs no
// document reload, and a late answer must not replace the active identity.
test.use({ serviceWorkers: "block" });

test("a hidden account owner can read their saved venues", async ({ page, browser }) => {
  const auth = await installAuthDoubles(page);
  auth.setServerHandle("pubmaxx_smoke");
  await page.route("**/api/profiles/pubmaxx_smoke**", (route) => route.fulfill({
    status: route.request().headers().authorization ? 200 : 401,
    json: {
    profile: { id: ACCOUNTS.A.id, handle: "pubmaxx_smoke", displayName: "Smoke",
      bio: "", createdAt: "2026-08-01T12:00:00Z", updatedAt: "2026-08-01T12:00:00Z" },
    counts: { followers: 0, following: 0 }, socialLinks: [],
  } }));
  await page.route("**/api/saved-pubs?handle=pubmaxx_smoke", (route) => route.fulfill({
    status: route.request().headers().authorization ? 200 : 401,
    json: {
    saved: [{ venueId: "venue-xjf3n0", venueName: "Arnos Arms", venueMapUrl: "/map?sel=venue-xjf3n0",
      listType: "Want to Visit", savedAt: "2026-08-01T12:00:00Z" }],
  } }));
  await seedSignedIn(page, "A");
  await page.goto("/u/you#saved-pubs");
  await expect(page).toHaveURL(/\/u\/you(?:#saved-pubs)?$/);
  await expect(page.locator(".profileHandle")).toHaveText("@pubmaxx_smoke");
  const ownerReload = await page.reload();
  expect(ownerReload?.status()).toBe(200);
  await expect(page.locator("#saved-pubs .savedItem", { hasText: "Arnos Arms" })).toBeVisible();
  const visitor = await browser.newContext({ baseURL: new URL(page.url()).origin });
  try {
    const answer = await visitor.request.get("/u/pubmaxx_smoke");
    expect(answer.status()).toBe(404);
  } finally {
    await visitor.close();
  }
});

async function prepare(page: Page) {
  const auth = await installAuthDoubles(page);
  await storeThemeChoice(page, "light");
  await page.route((url) => url.pathname === "/api/identity/handle/resolve" &&
    Object.values(ACCOUNTS).some((account) => account.handle === url.searchParams.get("handle")), (route) => {
    const handle = new URL(route.request().url()).searchParams.get("handle");
    return route.fulfill({ json: { status: "live", currentHandle: handle, redirect: false } });
  });
  await page.route((url) => /^\/api\/profiles\/(karan|karansznx)$/.test(url.pathname), (route) => {
    const account = new URL(route.request().url()).pathname.endsWith("/karan") ? ACCOUNTS.A : ACCOUNTS.B;
    return route.fulfill({ json: {
      profile: { id: account.id, handle: account.handle, displayName: account.name,
        bio: "Disposable F14 profile", createdAt: "2026-08-01T12:00:00Z", updatedAt: "2026-08-01T12:00:00Z" },
      counts: { followers: 0, following: 0 }, socialLinks: [],
    } });
  });
  await page.route("**/api/social/access", (route) => route.fulfill({ json: {
    state: "verified", viewerHandle: ACCOUNTS.A.handle, draftScope: "a".repeat(43),
  } }));
  await page.route("**/api/social/posts**", (route) => route.fulfill({ json: { posts: [], nextCursor: null } }));
  await seedSignedIn(page, "A");
  return auth;
}

async function shot(page: Page, info: TestInfo, name: string) {
  const path = info.outputPath(`${name}.png`);
  await capturePage(page, { path });
  await info.attach(name, { path, contentType: "image/png" });
}

async function markDocument(page: Page) {
  await page.locator("html").evaluate((root) => { root.dataset.f14Document = "original"; });
}

async function expectRecovered(page: Page, surface: string) {
  await expect.poll(async () => (await readDeviceIdentity(page)).handle).toBe(ACCOUNTS.A.handle);
  if (surface === "you") {
    await expect(page).toHaveURL(new RegExp(`/u/${ACCOUNTS.A.handle}$`));
    await expect(page.locator(".profileDisplayName")).toHaveText(ACCOUNTS.A.name);
  } else {
    await expect(page.locator(".socialBoundary")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Write a post", exact: true })).toBeEnabled();
  }
  await expect(page.locator("html")).toHaveAttribute("data-f14-document", "original");
}

test("switching accounts rejects the previous account's late identity", async ({ page }, info) => {
  test.setTimeout(60_000);
  await prepare(page);
  // Remember both sessions before testing the mounted account switch.
  await page.goto("/login");
  await expect(page.locator(".loginPageHandle")).toHaveText(`@${ACCOUNTS.A.handle}`);
  await page.evaluate(() => localStorage.setItem("__e2e_signed_in_account", "B"));
  await page.goto("/login");
  await expect(page.locator(".loginPageHandle")).toHaveText(`@${ACCOUNTS.B.handle}`);
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  let started = 0;
  let completed = 0;
  await page.route("**/api/identity/handle/current", async (route) => {
    const bearer = await route.request().headerValue("authorization");
    // The B session restored on navigation carries the fixture's opaque token.
    if (bearer === "Bearer pubmaxx-e2e-access-token-B") {
      started += 1;
      await held;
      await route.fulfill({ json: { handle: ACCOUNTS.B.handle } });
      completed += 1;
    } else await route.fulfill({ json: { handle: ACCOUNTS.A.handle } });
  });
  try {
    await page.goto("/social");
    await expect.poll(() => started).toBeGreaterThan(0);
    await markDocument(page);
    await page.getByRole("button", { name: /Account options/ }).first().click();
    const menu = page.locator(".authAccountMenu");
    await menu.getByRole("button", { name: "Switch account", exact: true }).click();
    await menu.locator(".authSwitcherRow").filter({
      has: page.getByText(`@${ACCOUNTS.A.handle}`, { exact: true }),
    }).click();
    await expectRecovered(page, "social");
    release();
    await expect.poll(() => completed).toBeGreaterThan(0);
    await expectRecovered(page, "social");
    await shot(page, info, "active-account-after-late-identity");
  } finally { release(); }
});

test("a failed check after leaving the page keeps the open password form and what was typed", async ({ page }) => {
  await prepare(page);
  let down = false;
  await page.route("**/api/identity/handle/current", (route) => {
    if (!down) return route.fulfill({ json: { handle: ACCOUNTS.A.handle, hasPassword: false } });
    return route.fulfill({ status: 503, json: { error: "Unavailable", code: "UNAVAILABLE" } });
  });
  await page.goto("/u/you#your-details");
  const password = page.locator('input[name="new-password"]');
  await password.fill("Pubmaxx1!");
  await capturePage(page, { path: `${process.env.PW_SHOTS ?? test.info().outputDir}/password-typed.png` });

  const refused = page.waitForResponse((response) =>
    response.url().endsWith("/api/identity/handle/current") && response.request().method() === "GET" && response.status() === 503);
  down = true;
  await page.evaluate(() => {
    for (const state of ["hidden", "visible"]) {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
      document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
    }
  });
  await (await refused).finished();
  await page.evaluate(() => new Promise((painted) => requestAnimationFrame(() => requestAnimationFrame(painted))));
  await expect(page.getByText("Your profile could not load")).toHaveCount(0);
  await expect(password).toHaveValue("Pubmaxx1!");
  await capturePage(page, { path: `${process.env.PW_SHOTS ?? test.info().outputDir}/password-back.png` });
});
