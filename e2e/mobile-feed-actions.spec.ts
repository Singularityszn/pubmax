import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "@playwright/test";

import { ACCOUNTS, installAuthDoubles, seedSignedIn } from "./helpers/authDoubles";
import { expectHydrated } from "./helpers/streamedPage";

const id = "60000000-0000-4000-8000-000000000081";
const socialRoutes = [
  { path: "/social?feed=nearby&area=camden", name: "Social" },
  { path: `/social?post=${id}`, name: "Shared post" },
  { path: "/activity", name: "Activity" },
  { path: "/messages", name: "Messages" },
  { path: `/messages/${id}`, name: "Conversation", role: "region" as const },
  { path: "/social/leaderboard", name: "You and your mates" },
  { path: "/social/leagues", name: "Your leagues" },
  { path: `/social/leagues/${id}`, name: "League" },
  { path: "/social/leagues/join/ABCDEFGH", name: "Join a league" },
  { path: "/u/night_owl/people/following", name: "Following" },
  { path: `/social/crews/${id}`, name: "This crew isn't open to you." },
];

test.use({ viewport: { width: 390, height: 844 } });

for (const { path } of socialRoutes) {
  test(`signed-out Social gate on ${path}`, async ({ page }) => {
    await page.route("**/api/social/crews/**", (route) => route.fulfill({ status: 404 }));
    await page.goto(path);
    const main = page.getByRole("main");
    const gateTitle = path === "/messages" ? "Messages" : "Your mates, their pints";
    await expect(main.getByRole("heading", { name: gateTitle, exact: true })).toBeVisible();
    const signIn = main.getByRole("link", { name: "Sign in", exact: true });
    await expect(signIn).toHaveAttribute("href", `/login?mode=signin&from=${encodeURIComponent(path)}`);
    expect((await signIn.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  });
}

test("signed-out visitors can open pub discovery", async ({ page }) => {
  await page.goto("/social?tab=discover");
  await expect(page.getByRole("main").getByRole("heading", { name: "Pubs and pints", exact: true })).toBeVisible();
});

test("claimed accounts can open pub discovery", async ({ page }) => {
  await installAuthDoubles(page);
  await seedSignedIn(page, "A");
  await page.goto("/social?tab=discover");
  await expect(page.getByRole("main").getByRole("heading", { name: "Pubs and pints", exact: true })).toBeVisible();
});

for (const { path, name, role = "heading" } of socialRoutes) {
  test(`claimed account can open ${path}`, async ({ page }) => {
    await installAuthDoubles(page);
    await seedSignedIn(page, "A");
    await page.route("**/api/social/access", (route) =>
      route.fulfill({ json: { state: "verified", viewerHandle: ACCOUNTS.A.handle, draftScope: "a".repeat(43) } }),
    );
    await page.route("**/api/social/crews/**", (route) => route.fulfill({ status: 404 }));
    await page.goto(path);
    await expect(page.getByRole("main").getByRole(role, { name, exact: true })).toBeVisible();
  });
}

test("a signed-in reader claims a handle and returns to the same Social lane", async ({ page }) => {
  const userId = randomUUID();
  const fixtureDirectory = process.env.PUBMAX_E2E_SOCIAL_PROFILE_DIR;
  if (!fixtureDirectory) throw new Error("The isolated Social profile fixture is unavailable.");
  const handle = `night_${userId.slice(0, 8)}`;
  const auth = await installAuthDoubles(page, { accountAId: userId });
  await seedSignedIn(page, "A", userId);
  auth.setServerHandle(null);
  await page.route("**/api/identity/handle/availability?**", (route) =>
    route.fulfill({ json: { available: true } }),
  );
  await page.route("**/api/identity/onboarding", (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    writeFileSync(join(fixtureDirectory, userId), handle, { mode: 0o600 });
    auth.setServerHandle(handle);
    return route.fulfill({ json: { handle } });
  });
  await page.route("**/api/social/access", (route) =>
    route.fulfill({ json: { state: "verified", viewerHandle: handle, draftScope: "a".repeat(43) } }),
  );
  await page.route("**/api/social/posts?**", (route) => route.fulfill({ json: { posts: [], nextCursor: null } }));
  const path = "/social?feed=nearby&area=camden";
  const response = await page.goto(path);
  const html = await response?.text();
  expect(html).toContain("Create your handle");
  expect(html).not.toContain("Find a crawl to join");
  const claim = page.getByRole("dialog");
  await expect(claim.getByLabel("Your handle")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Social", exact: true })).toHaveCount(0);
  await claim.getByLabel("Your handle").fill(handle);
  await claim.getByRole("button", { name: "Claim handle" }).click();
  await expect(page).toHaveURL(new RegExp("/social\\?feed=nearby&area=camden$"));
  await expect(page.getByRole("heading", { name: "Social", exact: true })).toBeVisible();
  const reloaded = await page.reload();
  expect(await reloaded?.text()).toContain("Find a crawl to join");
  await expect(page.getByRole("heading", { name: "Social", exact: true })).toBeVisible();
});

test("a public crawl shared from Social stays readable signed out", async ({ page }) => {
  await page.route(`**/api/social/crews/${id}/public`, (route) => route.fulfill({
    json: {
      kind: "public", crewId: id, title: "Friday in Camden", hostHandle: "night_owl",
      startsAt: "2027-01-01T18:30:00.000Z", placesLeft: null, spendBand: null, area: null,
      meetingPoint: { kind: "venue", name: "Camden Arms", lat: 51.541, lng: -0.142 },
    },
  }));
  await page.goto(`/social/crews/${id}`);
  await expect(page.getByRole("heading", { name: "Friday in Camden" })).toBeVisible();
});

test("the Social gate has one action and a way back to log a price", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const response = await page.goto("/feed");
  expect(response?.status()).toBe(200);
  await expect(page).toHaveURL(/\/social$/);
  const main = page.getByRole("main");
  await expect(main.locator("[data-primary-action]")).toHaveCount(1);
  const signIn = main.getByRole("link", { name: "Sign in", exact: true });
  await expect(signIn).toBeVisible();
  const box = await signIn.boundingBox();
  expect(box).not.toBeNull();
  expect(Math.round(box!.height)).toBeGreaterThanOrEqual(44);
  expect(Math.round(box!.width)).toBeGreaterThanOrEqual(44);
  await signIn.focus();
  await expect(signIn).toBeFocused();
  await expect(page.getByRole("link", { name: "Sign in", exact: true })).toHaveCount(1);
  const fits = await main.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  expect(fits).toBe(true);
  const logPrice = main.getByRole("link", { name: "Log a price", exact: true });
  await expectHydrated(logPrice);
  await expect(async () => {
    await logPrice.click();
    await expect(page).toHaveURL(/\/map\?log=1$/);
  }).toPass();
  expect(errors).toEqual([]);
});
