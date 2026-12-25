import { expect, test, type Page } from "./helpers/routeTeardown";
import {
  ACCOUNTS,
  accessJwt,
  installAuthDoubles,
  readDeviceIdentity,
  seedSignedIn,
} from "./helpers/authDoubles";

// The browser renders the real profile and card. Auth, Been, and the slim index
// are fixture-backed. These tests do not prove live account or database access.
test.use({ serviceWorkers: "block" });

const LAMB = { venueId: "venue-test-lamb", venueName: "The Lamb", lastDate: "", sources: ["been_here"] };
const UNKNOWN = { venueId: "venue-test-unknown", venueName: "Unknown pub", lastDate: "", sources: ["been_here"] };
const CARD = ".boroughBingoPreview";

async function installProfileDoubles(page: Page) {
  let ownerReads = 0;
  await page.route((url) => url.pathname === `/api/profiles/${ACCOUNTS.A.handle}`, (route) => route.fulfill({
    json: {
      profile: { id: ACCOUNTS.A.id, handle: ACCOUNTS.A.handle, displayName: ACCOUNTS.A.name, createdAt: "2026-08-01T12:00:00Z", updatedAt: "2026-08-01T12:00:00Z" },
      socialLinks: [], counts: { followers: 0, following: 0 }, viewerFollowing: false, followsViewer: false,
    },
  }));
  await page.route((url) => url.pathname === `/api/profiles/${ACCOUNTS.A.handle}/been`, async (route) => {
    const bearer = await route.request().headerValue("authorization");
    const owner = bearer === "Bearer pubmaxx-e2e-access-token-A" || bearer === `Bearer ${accessJwt(ACCOUNTS.A)}`;
    if (owner) ownerReads += 1;
    await route.fulfill({ json: { access: owner ? "full" : "shared", status: "ready", count: owner ? 2 : 0, venues: owner ? [LAMB, UNKNOWN] : [], wantToTryCount: null, cover: null } });
  });
  return () => ownerReads;
}

async function previewOn(page: Page, enabled: boolean) {
  await page.addInitScript((on) => {
    localStorage.setItem("pubmax-wild", "1");
    if (on) localStorage.setItem("pubmax-wild-night-preview", "borough-bingo");
    else localStorage.removeItem("pubmax-wild-night-preview");
  }, enabled);
}

test("fixture-backed visitor and signed-out views do not show the private card", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installAuthDoubles(page);
  await installProfileDoubles(page);
  await previewOn(page, true);
  await page.goto(`/u/${ACCOUNTS.A.handle}`);
  await expect(page.locator(".profileIdentity")).toBeVisible();
  await expect(page.locator(CARD)).toHaveCount(0);
  await seedSignedIn(page, "B");
  await page.goto(`/u/${ACCOUNTS.A.handle}`);
  await expect.poll(async () => (await readDeviceIdentity(page)).handle).toBe(ACCOUNTS.B.handle);
  await expect(page.locator(CARD)).toHaveCount(0);
});
