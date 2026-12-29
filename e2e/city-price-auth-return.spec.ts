import { expect, test, type Page } from "./helpers/routeTeardown";

import {
  ACCOUNTS,
  AUTH_STORAGE_KEY,
  accessJwt,
  installAuthDoubles,
} from "./helpers/authDoubles";
import { installDeterministicMapBasemap } from "./helpers/mapNetworkFixtures";
import { tapMapLogPrice } from "./helpers/mobileMapShell";

test.setTimeout(90_000);
test.use({ serviceWorkers: "block" });

async function preparePage(page: Page, baseURL: string | undefined) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.localStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
  });
  // A production build sends sign-in to the canonical origin. Keep that
  // origin in the browser and serve every request from this test build.
  await page.route("https://pubmaxxing.com/**", async (route) => {
    const url = new URL(route.request().url());
    const response = await route.fetch({ url: `${baseURL}${url.pathname}${url.search}` });
    await route.fulfill({ response });
  });
  await installAuthDoubles(page);
  // The doubles reseed the session on every document. Keep the account that the callback installed.
  await page.addInitScript(({ authStorageKey, accountId }) => {
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key: string, value: string) {
      if (key === authStorageKey && value.includes(accountId)) setItem.call(this, "__e2e_signed_in_account", "A");
      return setItem.call(this, key, value);
    };
  }, { authStorageKey: AUTH_STORAGE_KEY, accountId: ACCOUNTS.A.id });
  await installDeterministicMapBasemap(page);
}

for (const { city, drink, newTab } of [
  { city: "manchester", drink: "wine", newTab: false },
  { city: "bristol", drink: "cocktail", newTab: true },
] as const) {
  test(`${city} ${drink} price intent survives a locally owned auth callback`, async ({
    page, baseURL,
  }) => {
    await preparePage(page, baseURL);
    await page.goto(`https://pubmaxxing.com/map/${city}?drink=${drink}`);

    // "Log a price" in More map controls (it rode the floating create button
    // until the five-tab dock, 1 Nov 2026).
    await tapMapLogPrice(page);
    await expect(page.getByText("Pick a pub to log a price")).toBeVisible({
      timeout: 45_000,
    });
    const chosenPub = page.locator(".logIntentNearbyBtn").first();
    await expect(chosenPub).toBeVisible();
    const venueName = (
      await chosenPub.locator("span").first().textContent()
    )?.trim();
    expect(venueName).toBeTruthy();
    await chosenPub.click();

    const sheet = page.locator('.mobileSheetPortal[data-sheet-kind="venue"]');
    await expect(
      sheet.getByRole("heading", { name: "What did you pay?" }),
    ).toBeVisible();
    await expect(sheet).toContainText(venueName!);
    const price = sheet.getByRole("textbox", { name: new RegExp(`Price of a ${drink} at`) });
    await price.fill("5.20");
    await sheet.getByRole("button", { name: "Log it" }).click();
    const savedPrice = sheet.getByRole("region", { name: "Saved price" });
    await expect(savedPrice).toContainText("£5.20");
    await expect(savedPrice).toContainText("It isn’t on this pub’s page yet.");
    await page.reload();
    await expect(savedPrice).toContainText("£5.20", { timeout: 45_000 });
    let emailRedirect = "";
    await page.route("https://pubmaxx-e2e.supabase.co/auth/v1/otp**", async (route) => {
      const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
      if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers });
      emailRedirect = new URL(route.request().url()).searchParams.get("redirect_to") ?? "";
      await route.fulfill({ status: 200, headers, json: {} });
    });
    const signInLink = savedPrice.getByRole("link", { name: "Sign in" });
    const loginUrl = new URL((await signInLink.getAttribute("href"))!, "https://pubmaxxing.com");
    const returnUrl = new URL(loginUrl.searchParams.get("from")!, loginUrl.origin);
    await signInLink.click();
    const signIn = page.getByRole("dialog", { name: /Sign in/ });
    await signIn.locator('input[type="email"]').fill("drinker@example.test");
    await signIn.getByRole("button", { name: "Email me a link" }).click();
    await expect.poll(() => emailRedirect).not.toBe("");
    expect(returnUrl.pathname).toBe(`/map/${city}`);
    expect(returnUrl.searchParams.get("drink")).toBe(drink);
    expect(returnUrl.searchParams.get("sel")).toBeTruthy();
    expect(returnUrl.searchParams.get("contribute")).toBe("price");
    const venueId = returnUrl.searchParams.get("sel");
    const callback = new URL(emailRedirect);
    expect(callback.origin).toBe("https://pubmaxxing.com");
    expect(callback.pathname).toBe("/auth/callback");
    expect(callback.searchParams.get("_authAttempt")).toBeTruthy();
    expect(emailRedirect).not.toContain("5.20");
    // Follow the email destination. The browsing URL can contain extra map filters.
    const redirect = await page.request.get(`${baseURL}${callback.pathname}${callback.search}`, { maxRedirects: 0 });
    expect(redirect.status()).toBe(307);
    const destination = new URL(redirect.headers().location!, baseURL);
    const landing = new URL(destination.pathname + destination.search, callback.origin);
    expect(landing.searchParams.get("_authAttempt")).toBe(callback.searchParams.get("_authAttempt"));
    expect(landing.searchParams.get("_authCallback")).toBe("1");
    const callbackPage = newTab ? await page.context().newPage() : page;
    if (newTab) await preparePage(callbackPage, baseURL);
    landing.hash = new URLSearchParams({
      access_token: accessJwt(ACCOUNTS.A),
      refresh_token: ACCOUNTS.A.refreshToken,
      token_type: "bearer",
    }).toString();
    await callbackPage.goto(landing.toString());
    // A new account passes through the handle page on its way back to the pub.
    await callbackPage.waitForURL((url) =>
      url.pathname === `/map/${city}` && !url.hash && !url.searchParams.has("_authCallback") && !url.searchParams.has("_authAttempt"),
    );

    await expect
      .poll(() =>
        callbackPage.evaluate((key) => {
          const raw = window.localStorage.getItem(key);
          return raw
            ? (JSON.parse(raw) as { user: { id: string } }).user.id
            : null;
        }, AUTH_STORAGE_KEY),
      )
      .toBe(ACCOUNTS.A.id);
    expect(
      await callbackPage.evaluate((key) => {
        const raw = window.localStorage.getItem(key);
        return raw
          ? (JSON.parse(raw) as { refresh_token: string }).refresh_token
          : null;
      }, AUTH_STORAGE_KEY),
    ).toBe(ACCOUNTS.A.refreshToken);
    await expect(
      callbackPage.getByRole("alert").filter({ hasText: "Sign in as" }),
    ).toHaveCount(0);
    expect(callbackPage.url()).not.toContain("access_token");
    expect(callbackPage.url()).not.toContain("refresh_token");
    expect(callbackPage.url()).not.toContain("_authCallback");
    const finalUrl = new URL(callbackPage.url());
    expect(finalUrl.hash).toBe("");
    expect(finalUrl.searchParams.has("_authAttempt")).toBe(false);
    expect(finalUrl.searchParams.get("drink")).toBe(drink);
    expect(finalUrl.searchParams.get("sel")).toBe(venueId);
    await expect(
      callbackPage.locator('.mobileSheetPortal[data-sheet-kind="venue"]').getByRole("textbox", {
        name: new RegExp(`Price of a ${drink} at ${venueName}`),
      }),
    ).toHaveValue("5.20", { timeout: 30_000 });
  });
}
