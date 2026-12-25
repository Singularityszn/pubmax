import { join } from "node:path";
import { expect, test, type Page, type Route } from "@playwright/test";

import { addSessionHint } from "@/e2e/helpers/authDoubles";
import { runnerShotDir } from "@/e2e/helpers/runnerShotDir";

const SOCIAL_TITLE = "Social";
const SOCIAL_PREVIEW_BOUNDARY =
  "Social is invite-only for now. It opens more widely soon.";

const post = (id: string, body: string, createdAt: string) => ({
  id,
  kind: "standard",
  visibility: "public",
  body,
  area: "camden",
  venueId: null,
  venueName: null,
  hashtags: [],
  commentPolicy: "open",
  photo: null,
  moderationState: "approved",
  featureRequest: null,
  revision: 0,
  editedAt: null,
  createdAt,
  updatedAt: createdAt,
  ownedByViewer: false,
  author: { handle: "night_owl" },
});

// The flag-on Social rehearsal uses the same synthetic provider session.
const E2E_AUTH_STORAGE_KEY = "sb-pubmaxx-e2e-auth-token";
const E2E_AUTH_USER_ID = "00000000-0000-4000-8000-000000000010";

async function seedSocialSession(page: Page, baseURL: string | undefined): Promise<void> {
  await addSessionHint(page, String(baseURL));
  await page.addInitScript(({ authStorageKey, userId }) => {
    window.localStorage.setItem(
      authStorageKey,
      JSON.stringify({
        access_token: `pubmaxx-e2e-access-token-${userId}`,
        refresh_token: "pubmaxx-e2e-refresh-token",
        expires_at: Math.floor(Date.now() / 1000) + 86_400,
        expires_in: 86_400,
        token_type: "bearer",
        user: {
          id: userId,
          aud: "authenticated",
          role: "authenticated",
          email: "social-shell@example.test",
          app_metadata: {},
          user_metadata: {},
          created_at: "2026-07-29T00:00:00.000Z",
        },
      }),
    );
  }, { authStorageKey: E2E_AUTH_STORAGE_KEY, userId: E2E_AUTH_USER_ID });
}

async function mockCanonicalIdentity(page: Page): Promise<void> {
  await page.route("**/api/identity/handle/current", async (route) => {
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({ handle: "night_owl" }),
    });
  });
}

async function mockAccess(
  page: Page,
  state: string,
  status = 200,
): Promise<void> {
  await page.route("**/api/social/access", async (route) => {
    await route.fulfill({
      status,
      contentType: "application/json",
      body: JSON.stringify(
        state === "verified"
          ? {
              state,
              viewerHandle: "night_owl",
              draftScope: "a".repeat(43),
            }
          : { state },
      ),
    });
  });
}

async function mockActivity(page: Page, items: unknown[] = []): Promise<void> {
  await page.route("**/api/social/interactions?**", async (route) => {
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify(new URL(route.request().url()).searchParams.get("view") === "summary"
        ? { summary: { cheered: false, saved: false, cheerCount: 0 } }
        : { items, nextCursor: null }),
    });
  });
}

async function fulfil<T extends { id: string; createdAt: string }>(
  route: Route,
  posts: T[],
  nextCursor: string | null = null,
) {
  const last = posts.at(-1);
  const scannedThrough = nextCursor && last ? { id: last.id, createdAt: last.createdAt } : null;
  await route.fulfill({
    json: { posts, nextCursor, scannedThrough },
  });
}

test.beforeEach(async ({ page, baseURL }) => {
  await seedSocialSession(page, baseURL);
  await mockCanonicalIdentity(page);
  await page.addInitScript(() => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
  });
});

test("preview shows one safe boundary and never requests or leaks protected posts", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockAccess(page, "preview");
  let postReads = 0;
  let activityReads = 0;
  await page.route("**/api/social/posts**", async (route) => {
    postReads += 1;
    await fulfil(route, [
      post("protected", "Protected words", "2026-08-05T19:00:00.000Z"),
    ]);
  });
  await page.route("**/api/social/interactions?**", async (route) => {
    activityReads += 1;
    await route.abort();
  });

  const response = await page.goto("/social");
  expect(response?.status()).toBe(200);
  // Social is live by default (lib/socialLaunch.ts), so the surface is named
  // "Social" and the Screen head (#1402) carries the page's one h1. The
  // invite-only boundary is an EmptyState line, not a heading.
  await expect(
    page.getByRole("heading", { level: 1, name: SOCIAL_TITLE, exact: true }),
  ).toBeVisible();
  await expect(page.getByText(SOCIAL_PREVIEW_BOUNDARY, { exact: true })).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Feed", exact: true }),
  ).toHaveAttribute("aria-current", "page");
  await expect(page.getByText("Protected words")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Following" })).toHaveCount(0);
  expect(postReads).toBe(0);
  expect(activityReads).toBe(0);

  const landmarks = await page.locator("main").count();
  const h1s = await page.locator("h1").count();
  expect({ landmarks, h1s }).toEqual({ landmarks: 1, h1s: 1 });
  await expect(
    page.locator('main nav[aria-label="Site navigation"]'),
  ).toHaveCount(0);
});

test("verified lanes stay chronological, wait for Nearby area, paginate explicitly, and keep cursor out of URL", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockAccess(page, "verified");
  await mockActivity(page);
  const requests: string[] = [];
  await page.route("**/api/social/posts**", async (route) => {
    const url = new URL(route.request().url());
    requests.push(`${url.pathname}?${url.searchParams.toString()}`);
    const lane = url.searchParams.get("lane");
    const cursor = url.searchParams.get("cursor");
    if (lane === "following" && cursor === null) {
      await fulfil(
        route,
        [
          post("newer", "Newest first", "2026-08-05T19:00:00.000Z"),
          post("older", "Older second", "2026-08-05T18:00:00.000Z"),
        ],
        "viewer-bound-page-2",
      );
      return;
    }
    if (cursor === "viewer-bound-page-2") {
      await fulfil(route, [
        post("oldest", "Oldest loaded", "2026-08-05T17:00:00.000Z"),
      ]);
      return;
    }
    await fulfil(route, [
      post(`${lane}-1`, `${lane} lane`, "2026-08-05T16:00:00.000Z"),
    ]);
  });

  await page.goto("/social");
  await expect(page.locator(".socialPostCard")).toHaveCount(2);
  await expect(
    page.locator(".socialPostBody").allTextContents(),
  ).resolves.toEqual(["Newest first", "Older second"]);
  await page.screenshot({
    path: join(runnerShotDir("pubmax-social-shell"), "verified-feed-390.png"),
    fullPage: true,
  });

  await page.getByRole("button", { name: "Load more" }).click();
  await expect(page.locator(".socialPostCard")).toHaveCount(3);
  expect(page.url()).not.toContain("cursor");

  const beforeNearby = requests.length;
  await page.getByRole("link", { name: "Nearby", exact: true }).click();
  await expect(page).toHaveURL(/\/social\?feed=nearby$/);
  await expect(page.getByLabel("Nearby area")).toBeVisible();
  expect(requests).toHaveLength(beforeNearby);

  await page.getByLabel("Nearby area").selectOption("camden");
  await expect(page).toHaveURL(/feed=nearby&area=camden/);
  await expect(page.getByText("nearby lane")).toBeVisible();
  expect(requests.at(-1)).toContain("lane=nearby&area=camden");
});

test("a reader can report a post and separately confirm a block on its author", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockAccess(page, "verified");
  await mockActivity(page);
  const author = "garden_quiz";
  const item = { ...post("quiz-post", "Who is coming to the quiz?", "2026-10-26T18:00:00.000Z"), author: { handle: author } };
  await page.route("**/api/social/posts**", (route) => fulfil(route, [item]));
  await page.route("**/api/social/outbox", (route) => route.fulfill({ json: { posts: [] } }));
  await page.route((url) => url.pathname === `/api/profiles/${author}`, (route) => route.fulfill({ json: {
    profile: { id: "50000000-0000-4000-8000-000000000099", handle: author, displayName: "Garden Quiz", visibility: "public" },
    projection: "full", socialLinks: [], counts: { followers: 0, following: 0 },
  } }));
  await page.route(`**/api/social/interactions?view=relationship&handle=${author}`, (route) =>
    route.fulfill({ json: { relationship: { muted: false, blocked: false } } }));
  const writes: unknown[] = [];
  await page.route("**/api/social/interactions", async (route) => {
    const request = route.request();
    writes.push({ method: request.method(), payload: request.postDataJSON() });
    await route.fulfill(writes.length === 1 ? { status: 503, json: { error: "Unavailable" } } : { json: { ok: true } });
  });
  await page.goto("/social");
  const report = page.getByRole("button", { name: "Report this post" });
  const reportedPost = page.getByRole("article").filter({ has: report });
  await report.click();
  const reasons = page.getByRole("group", { name: "Why are you reporting this post?" });
  await expect(reasons).toBeVisible();
  await reasons.evaluate((element) => element.scrollIntoView({ block: "center" }));
  await expect(reasons).toBeInViewport({ ratio: 1 });
  await reportedPost.screenshot({ path: testInfo.outputPath("report-options.png") });
  await report.click();
  await expect(reasons).toBeHidden();
  expect(writes).toHaveLength(0);
  const send = async () => {
    await report.click();
    await reasons.getByRole("button", { name: "Harassment" }).click();
  };
  await send();
  await expect(page.getByText("That report did not send. Try again.")).toBeVisible();
  await reportedPost.screenshot({ path: testInfo.outputPath("report-retry.png") });
  await send();
  await expect(page.getByText("Reported. The team reads every report.")).toBeVisible();
  const submission = { method: "POST", payload: { action: "report", kind: "post", id: item.id, reason: "harassment" } };
  expect(writes).toEqual([submission, submission]);
  await reportedPost.screenshot({ path: testInfo.outputPath("report-sent.png") });

  await page.getByRole("link", { name: `@${author}`, exact: true }).click();
  await expect(page).toHaveURL(`/u/${author}`);
  await page.getByText("Mute or block", { exact: true }).click();
  const block = page.getByRole("button", { name: `Block @${author}`, exact: true });
  await block.click();
  await page.getByRole("button", { name: "Keep them" }).click();
  expect(writes).toEqual([submission, submission]);
  await block.click();
  const confirm = page.getByRole("button", { name: `Yes, block @${author}` });
  await confirm.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("block-confirm.png") });
  await confirm.click();
  await expect(page.getByRole("button", { name: `Unblock @${author}` })).toBeVisible();
  expect(writes).toEqual([submission, submission, { method: "PUT", payload: { action: "block", targetHandle: author } }]);
  await page.screenshot({ path: testInfo.outputPath("block-done.png") });
});

test("verified Activity rail shows reauthorised generic notifications only", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await mockAccess(page, "verified");
  await page.route("**/api/social/posts**", async (route) => {
    await fulfil(route, [
      post("post-a", "Visible post", "2026-08-05T19:00:00.000Z"),
    ]);
  });
  let activityReads = 0;
  await page.route("**/api/social/interactions?**", async (route) => {
    const view = new URL(route.request().url()).searchParams.get("view");
    if (view === "summary") {
      await route.fulfill({ json: { summary: { cheered: false, saved: false, cheerCount: 0 } } });
      return;
    }
    expect(view).toBe("notifications");
    activityReads += 1;
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        items: [
          {
            id: "11111111-1111-4111-8111-111111111111",
            kind: "comment",
            sourcePostId: "22222222-2222-4222-8222-222222222222",
            readAt: null,
            createdAt: "2026-08-05T19:00:00.000Z",
            protectedText: "must never render",
          },
        ],
        nextCursor: null,
      }),
    });
  });

  await page.goto("/social");
  await expect(page.getByRole("heading", { name: "Activity" })).toBeVisible();
  await expect(page.getByText("New comment")).toBeVisible();
  await expect(page.getByText("must never render")).toHaveCount(0);
  await expect(
    page.getByText("22222222-2222-4222-8222-222222222222"),
  ).toHaveCount(0);
  await expect(
    page.locator('.socialContextRail a[href="/activity"]'),
  ).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Open Activity" })).toHaveCount(
    0,
  );
  expect(activityReads).toBe(1);
});
