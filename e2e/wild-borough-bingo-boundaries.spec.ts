import { expect, test, type Page } from "@playwright/test";
import {
  ACCOUNTS, installAuthDoubles, readDeviceIdentity, seedSignedIn,
  expectBothAccountsRemembered, switchAccountOnOwnPhoneProfile,
} from "./helpers/authDoubles";
import { storeThemeChoice } from "./helpers/themeClock";

// Oracle: B6 acceptance requires both switches, an owner/full read, and an
// unambiguous pub ID. Provider and read boundaries are disposable fixtures.
// The profile, index parser, account controls, join, and rendered card are real.
test.use({ serviceWorkers: "block", reducedMotion: "reduce" });
const CARD = ".boroughBingoPreview";
const lamb = { venueId: "venue-1yd70c7", venueName: "The Lamb", lastDate: "", sources: ["been_here"] };
const row = (id: string, borough: string, kind?: string) => ({
  id, name: id === lamb.venueId ? "The Lamb" : "Boundary fixture", borough,
  lat: 51.52, lng: -0.12, cheapestPrice: null, ...(kind ? { kind } : {}),
});

async function setup(page: Page, options: { wild?: boolean; access?: string; been?: object[] } = {}) {
  await page.setViewportSize({ width: 390, height: 844 });
  const stub = await installAuthDoubles(page);
  await storeThemeChoice(page, "light");
  await page.addInitScript((wild) => {
    localStorage.setItem("pubmax-wild", wild ? "1" : "0");
    localStorage.setItem("pubmax-wild-night-preview", "borough-bingo");
  }, options.wild !== false);
  await page.route((url) => url.pathname === `/api/profiles/${ACCOUNTS.A.handle}`, (route) => route.fulfill({ json: {
    profile: { id: ACCOUNTS.A.id, handle: ACCOUNTS.A.handle, displayName: ACCOUNTS.A.name, createdAt: "2026-08-01T12:00:00Z", updatedAt: "2026-08-01T12:00:00Z" },
    socialLinks: [], counts: { followers: 0, following: 0 }, viewerFollowing: false, followsViewer: false,
  } }));
  let reads = 0;
  const been = options.been ?? [lamb];
  await page.route((url) => url.pathname === `/api/profiles/${ACCOUNTS.A.handle}/been`, async (route) => {
    reads += 1;
    await route.fulfill({ json: { access: options.access ?? "full", status: "ready", count: been.length, venues: been, wantToTryCount: null, cover: null } });
  });
  return { stub, reads: () => reads };
}

async function owner(page: Page) {
  await seedSignedIn(page, "A");
  await page.goto(`/u/${ACCOUNTS.A.handle}`);
  await expect.poll(async () => (await readDeviceIdentity(page)).handle).toBe(ACCOUNTS.A.handle);
}

test("missing IDs, unknown boroughs, cafes, and same-name pubs cannot add marks", async ({ page }, info) => {
  const extra = ["missing", "unknown", "cafe", "same-name"].map((venueId) => ({ ...lamb, venueId }));
  await setup(page, { been: [lamb, ...extra] });
  await page.route("**/data/venues_slim.json*", (route) => route.fulfill({ json: { revision: "local", rows: [
    row(lamb.venueId, "Camden"), row("unknown", "Unknown"), row("cafe", "Hackney", "cafe"),
    { ...row("different-id", "Southwark"), name: "The Lamb" },
  ] } }));
  await owner(page);
  const card = page.locator(CARD);
  await expect(card).toBeVisible();
  await expect(card.locator("li")).toHaveCount(33);
  await expect(card.getByRole("link")).toHaveCount(1);
  await expect(card.getByRole("link")).toHaveAttribute("href", /sel=venue-1yd70c7/);
  await expect(card).not.toContainText(/\b(score|streak|rank|leaderboard)\b|\d+%|\d{4}-\d{2}-\d{2}/i);
  await page.locator(CARD).screenshot({ path: info.outputPath("unsupported-records-unmarked.png") });
});

test("loaded old-owner marks disappear during a mounted account switch", async ({ page }, info) => {
  const { stub } = await setup(page);
  await seedSignedIn(page, "A");
  await page.goto("/today");
  await expect.poll(async () => (await readDeviceIdentity(page)).handle).toBe(ACCOUNTS.A.handle);
  await stub.signedInAs("B");
  await page.goto("/today");
  await expect.poll(async () => (await readDeviceIdentity(page)).handle).toBe(ACCOUNTS.B.handle);
  await expectBothAccountsRemembered(page);
  await stub.signedInAs("A");
  await page.route("**/data/venues_slim.json*", (route) => route.fulfill({ json: { revision: "local", rows: [row(lamb.venueId, "Camden")] } }));
  await page.goto(`/u/${ACCOUNTS.A.handle}`);
  await expect(page.locator(CARD).getByRole("link", { name: /Camden.*The Lamb/ })).toBeVisible();
  await page.locator(CARD).screenshot({ path: info.outputPath("loaded-before-switch.png") });
  await switchAccountOnOwnPhoneProfile(page, "A", "B");
  await expect.poll(async () => (await readDeviceIdentity(page)).handle).toBe(ACCOUNTS.B.handle);
  await expect(page.locator(CARD)).toHaveCount(0);
  await expect(page.getByText("Loading London boroughs…")).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("loaded-after-switch-cleared.png"), fullPage: true });
});

const elevenBoroughs = ["Barnet", "Bexley", "Brent", "Bromley", "Camden", "Croydon", "Ealing", "Enfield", "Greenwich", "Hackney", "Haringey"];

async function stampedGeography(page: Page) {
  await page.route((url) => url.pathname === "/api/pint-drops" && url.searchParams.get("author") === ACCOUNTS.A.handle,
    (route) => route.fulfill({ json: { drops: [], passportAreas: elevenBoroughs } }));
}

test("mutual visitor retains only the normal count while the private preview stays absent", async ({ page }, info) => {
  await setup(page);
  await stampedGeography(page);
  await page.route((url) => url.pathname === `/api/profiles/${ACCOUNTS.A.handle}`, (route) => route.fulfill({ json: {
    profile: { id: ACCOUNTS.A.id, handle: ACCOUNTS.A.handle, displayName: ACCOUNTS.A.name },
    socialLinks: [], counts: { followers: 1, following: 1 }, viewerFollowing: true, followsViewer: true,
  } }));
  await seedSignedIn(page, "B");
  await page.goto(`/u/${ACCOUNTS.A.handle}`);
  await expect.poll(async () => (await readDeviceIdentity(page)).handle).toBe(ACCOUNTS.B.handle);
  await expect(page.locator(".boroughBingo__count")).toHaveText("Borough bingo: 11 of 33 boroughs");
  await expect(page.locator(CARD)).toHaveCount(0);
  await expect(page.locator("#borough-bingo")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Share your card" })).toHaveCount(0);
  await page.locator(".boroughBingo__count").screenshot({ path: info.outputPath("mutual-count-only.png") });
});
