import { expect, test } from "./helpers/routeTeardown";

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

for (const { city, drink } of [
  { city: "manchester", drink: "wine" },
  { city: "bristol", drink: "cocktail" },
] as const) {
  test(`${city} ${drink} price intent survives a locally owned auth callback`, async ({
    page, baseURL,
  }) => {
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
    await installDeterministicMapBasemap(page);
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
    await expect(sheet.getByRole("button", { name: "Log it" })).toHaveCount(0);
    await page.route("https://pubmaxx-e2e.supabase.co/auth/v1/otp**", async (route) => {
      const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
      if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers });
      await route.fulfill({ status: 200, headers, json: {} });
    });
    await sheet.locator('input[type="email"]').fill("drinker@example.test");
    await sheet.getByRole("button", { name: "Email me a link" }).click();
    await expect(sheet.getByRole("button", { name: "Link sent", exact: true })).toBeVisible();
    const returnUrl = new URL(page.url());
    expect(returnUrl.pathname).toBe(`/map/${city}`);
    expect(returnUrl.searchParams.get("drink")).toBe(drink);
    expect(returnUrl.searchParams.get("sel")).toBeTruthy();
    expect(returnUrl.searchParams.get("contribute")).toBe("price");
    const venueId = returnUrl.searchParams.get("sel");
    const attemptId = "a".repeat(32);
    await page.evaluate((id) => {
      const expiresAt = Date.now() + 60_000;
      window.localStorage.setItem(
        "pubmax_auth_active_attempt",
        JSON.stringify({
          id,
          expiresAt,
          callbackClaimed: false,
        }),
      );
      window.sessionStorage.setItem(
        "pubmax_auth_tab_attempt",
        JSON.stringify({ id, expiresAt }),
      );
    }, attemptId);
    returnUrl.searchParams.set("_authCallback", "1");
    returnUrl.searchParams.set("_authAttempt", attemptId);
    returnUrl.hash = new URLSearchParams({
      access_token: accessJwt(ACCOUNTS.A),
      refresh_token: ACCOUNTS.A.refreshToken,
      token_type: "bearer",
    }).toString();
    await page.goto(returnUrl.toString());

    await expect
      .poll(() =>
        page.evaluate((key) => {
          const raw = window.localStorage.getItem(key);
          return raw
            ? (JSON.parse(raw) as { user: { id: string } }).user.id
            : null;
        }, AUTH_STORAGE_KEY),
      )
      .toBe(ACCOUNTS.A.id);
    expect(
      await page.evaluate((key) => {
        const raw = window.localStorage.getItem(key);
        return raw
          ? (JSON.parse(raw) as { refresh_token: string }).refresh_token
          : null;
      }, AUTH_STORAGE_KEY),
    ).toBe(ACCOUNTS.A.refreshToken);
    await expect(
      page.getByRole("alert").filter({ hasText: "Sign in as" }),
    ).toHaveCount(0);
    await expect.poll(() => page.url()).not.toContain("access_token");
    expect(page.url()).not.toContain("refresh_token");
    expect(page.url()).not.toContain("_authCallback");
    const finalUrl = new URL(page.url());
    expect(finalUrl.hash).toBe("");
    expect(finalUrl.searchParams.has("_authAttempt")).toBe(false);
    expect(finalUrl.pathname).toBe(`/map/${city}`);
    expect(finalUrl.searchParams.get("drink")).toBe(drink);
    expect(finalUrl.searchParams.get("sel")).toBe(venueId);
    await expect(
      sheet.getByRole("textbox", {
        name: new RegExp(`Price of a ${drink} at ${venueName}`),
      }),
    ).toHaveValue("5.20", { timeout: 30_000 });
  });
}
