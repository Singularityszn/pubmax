import { expect, test } from "@playwright/test";

import {
  COMMUNITY_SHEET_FIXTURE_MAP_PATH,
  COMMUNITY_SHEET_FIXTURE_VENUE_ID,
  COMMUNITY_SHEET_FIXTURE_VENUE_NAME,
} from "./helpers/communitySheetFixture";
import { ACCOUNTS, accessJwt, installAuthDoubles, readDeviceIdentity, seedSignedIn } from "./helpers/authDoubles";
import { installSavedPubsDouble } from "./helpers/savedPubsDouble";
import { runnerShotDir } from "./helpers/runnerShotDir";

// An owner's saved venue survives a full load of their own profile.
//
// DEFECT: the owner saved a venue, the API held it and the list page showed it,
// but a full load of /u/<handle> said "No saved venues yet." The profile asked
// for the saves while the session was still restoring. Restoring the session
// aborts every identity-bound request, so the read came back empty, the page
// fell back to the device's local view and nothing asked again.
//
// The keyless Playwright server has no Supabase, so the session and the durable
// saved-pubs store are browser route doubles. The save is the real venue-sheet
// control and the profile is the real page.

const SHOTS = runnerShotDir("pubmax-profile-saved-after-reload");
const LIST = "Want to Visit";
const LOCAL_SAVES_KEY = "pubmax:savedPubs:v1";
const EMPTY_TITLE = "No saved venues yet.";

type SavedRow = {
  venueId: string;
  venueName: string;
  venueMapUrl: string;
  listType: string;
  savedAt: string;
};

test.describe("profile saved venues after a full reload", () => {
  test("a guest bookmark survives sign-in and can be removed after a reload", async ({ page }) => {
    const auth = await installAuthDoubles(page);
    const rows: SavedRow[] = [];
    await installSavedPubsDouble(page, rows);
    const pub = `/pubs/${COMMUNITY_SHEET_FIXTURE_VENUE_ID}`;
    await page.goto(pub);
    const bookmark = page.getByRole("button", { name: "Want to visit", exact: true });
    await bookmark.click();
    await page.waitForURL(/\/login\?/);
    expect(new URL(page.url()).searchParams.get("from")).toContain(`${pub}?wantToVisit=`);
    expect(rows).toHaveLength(0);
    // The ask opens over the pub page and names the pub. The full page keeps the name.
    const ask = `Keep ${COMMUNITY_SHEET_FIXTURE_VENUE_NAME} for later`;
    const sheet = page.getByRole("dialog", { name: ask, exact: true });
    await expect(sheet).toBeVisible();
    await sheet.getByRole("button", { name: "Not now", exact: true }).click();
    await expect(page).toHaveURL(pub);
    await bookmark.click();
    await sheet.getByRole("link", { name: "More ways to sign in", exact: true }).click();
    await expect(page.getByRole("heading", { name: ask, level: 1, exact: true })).toBeVisible();
    await page.getByRole("tab", { name: "Sign in", exact: true }).click();
    await page.route("**/api/auth/handle-password", (route) => route.fulfill({ json: {
      status: "signed_in", session: { access_token: accessJwt(ACCOUNTS.A), refresh_token: ACCOUNTS.A.refreshToken },
    } }));
    await page.getByRole("button", { name: "Sign in with handle and password", exact: true }).click();
    await page.getByTestId("e2e-login-handle").fill(ACCOUNTS.A.handle);
    await page.getByTestId("e2e-login-password").fill("fixture-password-123");
    // The double recreates the installed account on each new document.
    await auth.signedInAs("A");
    await page.getByTestId("e2e-login-submit").click();
    await expect(bookmark).toHaveAttribute("aria-pressed", "true");
    await expect(page).toHaveURL(pub);
    const local = await page.evaluate((key) => JSON.parse(window.localStorage.getItem(key) ?? "[]"), LOCAL_SAVES_KEY);
    expect(local).toContainEqual(expect.objectContaining({ venueId: COMMUNITY_SHEET_FIXTURE_VENUE_ID, listType: LIST }));

    const openLists = page.getByRole("button", { name: "Save to a list", exact: true });
    const picker = page.getByRole("region", { name: "Save this venue to a list" });
    const wantToVisit = picker.getByRole("button", { name: /^✓?Want to Visit$/ });
    await page.getByText("More actions", { exact: true }).click();
    await openLists.click();
    await expect(wantToVisit).toHaveAttribute("aria-pressed", "true");

    await page.evaluate((key) => window.localStorage.removeItem(key), LOCAL_SAVES_KEY);
    await page.reload();
    await page.getByText("More actions", { exact: true }).click();
    await openLists.click();
    await expect(wantToVisit).toHaveAttribute("aria-pressed", "true");
    await wantToVisit.click();
    await expect(wantToVisit).toHaveAttribute("aria-pressed", "false");
    await expect(bookmark).toHaveAttribute("aria-pressed", "false");
  });

  test("the owner sees a saved venue on a full load of their profile", async ({ page }) => {
    test.slow();
    await installAuthDoubles(page);
    const store = await installSavedPubsDouble(page);
    // Record whether the empty state ever painted, from the first frame on.
    await page.addInitScript((title) => {
      const flag = "__pubmaxSawEmptySaved";
      (window as unknown as Record<string, boolean>)[flag] = false;
      const look = () => {
        if (document.body?.textContent?.includes(title)) {
          (window as unknown as Record<string, boolean>)[flag] = true;
        }
      };
      new MutationObserver(look).observe(document, { childList: true, subtree: true, characterData: true });
    }, EMPTY_TITLE);

    await seedSignedIn(page, "A");
    await page.goto(COMMUNITY_SHEET_FIXTURE_MAP_PATH);
    await expect
      .poll(async () => (await readDeviceIdentity(page)).handle, { timeout: 15_000 })
      .toBe(ACCOUNTS.A.handle);
    // The control reads the device handle when it mounts, so mount it again now
    // that the signed-in identity has written it.
    await page.reload();

    const sheet = page.getByRole("dialog").filter({
      has: page.getByRole("heading", { name: COMMUNITY_SHEET_FIXTURE_VENUE_NAME }),
    });
    await expect(sheet.getByRole("heading", { name: COMMUNITY_SHEET_FIXTURE_VENUE_NAME })).toBeVisible({
      timeout: 30_000,
    });
    await sheet.getByText("Your record", { exact: true }).click();
    await sheet.getByRole("button", { name: `Save ${COMMUNITY_SHEET_FIXTURE_VENUE_NAME} to a list` }).click();
    const [saved] = await Promise.all([
      page.waitForResponse(
        (response) =>
          response.request().method() === "POST" && new URL(response.url()).pathname === "/api/saved-pubs",
      ),
      sheet
        .getByRole("region", { name: "Save this venue to a list" })
        .getByRole("button", { name: LIST, exact: true })
        .click(),
    ]);
    expect(saved.ok()).toBe(true);

    // The save lives on the server. Drop this device's local copy so only the
    // durable read can put the venue on the profile.
    await page.evaluate((key) => window.localStorage.removeItem(key), LOCAL_SAVES_KEY);

    const beforeProfile = store.signedReads();
    await page.goto(`/u/${ACCOUNTS.A.handle}#saved-pubs`);
    const row = page
      .locator("#saved-pubs .savedList")
      .filter({ has: page.locator(".savedListName", { hasText: LIST }) })
      .locator(".savedItem", { hasText: COMMUNITY_SHEET_FIXTURE_VENUE_NAME });
    await expect(row).toBeVisible({ timeout: 20_000 });
    await expect(row).toBeInViewport();
    await expect(page.locator("#saved-pubs")).not.toContainText("We couldn't check followed lists.");
    expect(store.signedReads(), "the profile read went out with the session").toBeGreaterThan(beforeProfile);
    expect(
      await page.evaluate(() => (window as unknown as Record<string, boolean>).__pubmaxSawEmptySaved),
      "the empty state never painted before the saves arrived",
    ).toBe(false);
    await page.locator("#saved-pubs").screenshot({ path: `${SHOTS}/profile-saved-after-reload.png` });
  });

  test("a profile whose canonical handle read fails says so, and Retry brings back its saved venues", async ({ page }) => {
    test.slow();
    await installAuthDoubles(page);
    const venueId = "venue-e2e-canonical-down";
    const store = await installSavedPubsDouble(page, [
      {
        venueId,
        venueName: COMMUNITY_SHEET_FIXTURE_VENUE_NAME,
        venueMapUrl: `/map?sel=${venueId}`,
        listType: LIST,
        savedAt: new Date().toISOString(),
      },
    ]);
    // The session restores, but the account's handle does not come back until
    // the reader retries. Since #3070 the page cannot tell the owner from a
    // visitor without it, so it says the profile could not load.
    let handleDown = true;
    await page.route("**/api/identity/handle/current", (route) =>
      handleDown
        ? route.fulfill({ status: 503, contentType: "application/json", body: "{}" })
        : route.fallback(),
    );
    await seedSignedIn(page, "A");

    const beforeProfile = store.signedReads();
    await page.goto(`/u/${ACCOUNTS.A.handle}#saved-pubs`);
    const unavailable = page.getByRole("status", { name: "Your profile is unavailable" });
    await expect(unavailable).toBeVisible({ timeout: 20_000 });
    handleDown = false;
    await unavailable.getByRole("button", { name: "Retry" }).click();
    const row = page
      .locator("#saved-pubs .savedList")
      .filter({ has: page.locator(".savedListName", { hasText: LIST }) })
      .locator(".savedItem", { hasText: COMMUNITY_SHEET_FIXTURE_VENUE_NAME });
    await expect(row).toBeVisible({ timeout: 20_000 });
    await expect(page.locator("#saved-pubs .savedSection")).not.toHaveAttribute("aria-busy", "true");
    expect(store.signedReads(), "the profile read went out with the session").toBeGreaterThan(beforeProfile);
  });
});
