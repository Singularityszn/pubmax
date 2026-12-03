import { expect, test } from "@playwright/test";

import { ACCOUNTS, installAuthDoubles, seedSignedIn } from "./helpers/authDoubles";

const id = "60000000-0000-4000-8000-000000000081";
const socialRoutes = [
  { path: "/social?feed=nearby&area=camden", heading: "Plans, photos and people" },
  { path: `/social?post=${id}`, heading: "Shared post" },
  { path: "/activity", heading: "Activity" },
  { path: "/messages", heading: "Messages" },
  { path: `/messages/${id}`, heading: "Messages" },
  { path: "/social/leaderboard", heading: "You and your mates" },
  { path: "/social/leagues", heading: "Your leagues" },
  { path: `/social/leagues/${id}`, heading: "League" },
  { path: "/social/leagues/join/ABCDEFGH", heading: "Join a league" },
  { path: "/u/night_owl/people/following", heading: "Following" },
  { path: `/social/crews/${id}`, heading: "This crew isn't open to you." },
];

test.use({ viewport: { width: 390, height: 844 } });

for (const { path } of socialRoutes) {
  test(`signed-out Social gate on ${path}`, async ({ page }) => {
    await page.route("**/api/social/crews/**", (route) => route.fulfill({ status: 404 }));
    await page.goto(path);
    const main = page.getByRole("main");
    await expect(main.getByRole("heading", { name: "Sign in to use Social" })).toBeVisible();
    const signIn = main.getByRole("link", { name: "Sign in", exact: true });
    await expect(signIn).toHaveAttribute("href", `/login?mode=signin&from=${encodeURIComponent(path)}`);
    expect((await signIn.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  });
}

for (const { path, heading } of socialRoutes) {
  test(`claimed account can open ${path}`, async ({ page }) => {
    await installAuthDoubles(page);
    await seedSignedIn(page, "A");
    await page.route("**/api/social/access", (route) =>
      route.fulfill({ json: { state: "verified", viewerHandle: ACCOUNTS.A.handle, draftScope: "a".repeat(43) } }),
    );
    await page.route("**/api/social/crews/**", (route) => route.fulfill({ status: 404 }));
    await page.goto(path);
    await expect(page.getByRole("main").getByRole("heading", { name: heading, exact: true })).toBeVisible();
  });
}

test("a signed-in reader claims a handle and returns to the same Social lane", async ({ page }) => {
  const auth = await installAuthDoubles(page);
  await seedSignedIn(page, "A");
  auth.setServerHandle(null);
  await page.route("**/api/identity/handle/availability?**", (route) =>
    route.fulfill({ json: { available: true } }),
  );
  await page.route("**/api/identity/onboarding", (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    auth.setServerHandle("night_owl");
    return route.fulfill({ json: { handle: "night_owl" } });
  });
  await page.route("**/api/social/access", (route) =>
    route.fulfill({ json: { state: "verified", viewerHandle: "night_owl", draftScope: "a".repeat(43) } }),
  );
  await page.route("**/api/social/posts?**", (route) => route.fulfill({ json: { posts: [], nextCursor: null } }));
  const path = "/social?feed=nearby&area=camden";
  await page.goto(path);
  const claim = page.getByRole("dialog");
  await expect(claim.getByLabel("Your handle")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Plans, photos and people" })).toHaveCount(0);
  await claim.getByLabel("Your handle").fill("night_owl");
  await claim.getByRole("button", { name: "Claim handle" }).click();
  await expect(page).toHaveURL(new RegExp("/social\\?feed=nearby&area=camden$"));
  await expect(page.getByRole("heading", { name: "Plans, photos and people" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Post", exact: true })).toBeEnabled();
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

test("the Pubs and pints view stays open signed out", async ({ page }) => {
  await page.goto("/social?tab=discover");
  await expect(page.getByRole("heading", { name: "Pubs and pints", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Historic London", exact: true })).toBeVisible();
});

test("the Social gate has one action and a way back to Explore", async ({ page }) => {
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
  const fits = await main.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  expect(fits).toBe(true);
  await main.getByRole("link", { name: "Explore" }).click();
  await expect(page).toHaveURL(/\/map$/);
  expect(errors).toEqual([]);
});
