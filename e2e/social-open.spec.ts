import { expect, test, type Page } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { cleanupPerfAccounts, signInPerfAccount } from "./helpers/perfRealAuth";

const VIEWPORT = { width: 390, height: 844 };
const E2E_AUTH_USER_ID = "00000000-0000-4000-8000-000000000001";
const E2E_AUTH_STORAGE_KEY = "sb-pubmaxx-e2e-auth-token";
// 43 url-safe characters, the exact shape parseDraftScope accepts.
const DRAFT_SCOPE = "abcdefghijklmnopqrstuvwxyz0123456789abcdefg";

type SocialAccessMock = {
  state: "sign_in_required" | "onboarding_required" | "verified";
  handle: string | null;
};

async function seedSession(page: Page, userId: string, email: string): Promise<void> {
  await page.addInitScript(({ authStorageKey, userId: uid, email: userEmail }) => {
    window.localStorage.setItem(
      authStorageKey,
      JSON.stringify({
        access_token: `pubmaxx-e2e-access-token-${uid}`,
        refresh_token: "pubmaxx-e2e-refresh-token",
        expires_at: Math.floor(Date.now() / 1000) + 86_400,
        expires_in: 86_400,
        token_type: "bearer",
        user: {
          id: uid,
          aud: "authenticated",
          role: "authenticated",
          email: userEmail,
          app_metadata: {},
          user_metadata: {},
          created_at: "2026-07-29T00:00:00.000Z",
        },
      }),
    );
  }, {
    authStorageKey: E2E_AUTH_STORAGE_KEY,
    userId,
    email,
  });
}

async function installSocialOpenBoundary(
  page: Page,
  userId: string,
  access: SocialAccessMock,
  onboardingComplete: boolean,
): Promise<void> {
  await page.route("https://pubmaxx-e2e.supabase.co/**", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify({
        id: userId,
        aud: "authenticated",
        role: "authenticated",
        email: "social-open@example.test",
      }),
    });
  });
  await page.route("**/api/identity/handle/availability?**", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ available: true }),
    });
  });
  await page.route("**/api/identity/onboarding", async (route) => {
    if (route.request().method() === "POST") {
      access.state = "verified";
      access.handle = "night_owl";
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({
          complete: true,
          handle: "night_owl",
        }),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(
        onboardingComplete
          ? { complete: true, handle: access.handle ?? "night_owl" }
          : { complete: false },
      ),
    });
  });
  await page.route("**/api/identity/handle/current", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ handle: access.handle }),
    });
  });
  await page.route("**/api/social/access", async (route) => {
    const handle = access.handle;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(
        access.state === "verified" && handle
          ? {
              state: "verified",
              viewerHandle: handle,
              draftScope: DRAFT_SCOPE,
            }
          : {
              state: access.state,
            },
      ),
    });
  });
  await page.route("**/api/social/interactions?**", async (route) => {
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({ items: [], nextCursor: null }),
    });
  });
}

test.describe("social open dress rehearsal", () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(
      !process.env.PW_SOCIAL_OPEN,
      "Set PW_SOCIAL_OPEN=1 and export PUBMAX_SOCIAL_FRIENDS_LAUNCH=1 for the webServer",
    );
    testInfo.setTimeout(60_000);
  });

  test.afterEach(async () => {
    await cleanupPerfAccounts();
  });

  test.beforeEach(async ({ page }) => {
    await page.setViewportSize(VIEWPORT);
    await page.addInitScript(() => {
      window.localStorage.setItem("pubmax-tour-v1-done", "1");
      window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
    });
  });

  test("fresh sign-in claims a handle before opening the feed", async ({
    page,
  }) => {
    const access: SocialAccessMock = {
      state: "sign_in_required",
      handle: null,
    };

    await page.goto("/social");
    await expect(page.getByRole("heading", { name: "Your mates, their pints", exact: true })).toBeVisible();

    await signInPerfAccount(page, { claimHandle: false });
    access.handle = `night_${randomBytes(4).toString("hex")}`;

    await page.goto("/social");
    await expect(
      page.getByRole("heading", { name: "Let's get you in" }),
    ).toBeVisible();

    await page.getByLabel("Your handle").fill(access.handle!);
    await expect(page.getByText("Handle available.")).toBeVisible();
    await page.getByRole("button", { name: "Claim handle" }).click();

    const feed = page.getByRole("link", { name: "Feed", exact: true });
    await expect(feed).toBeVisible();
    await expect(feed).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("button", { name: "Write a post", exact: true })).toBeEnabled();
  });

  test("a handle claimed from Vibes fills the header without a reload", async ({ page }) => {
    await signInPerfAccount(page, { claimHandle: false });
    await page.goto("/today");
    const claim = page.getByRole("dialog", { name: "Let's get you in", exact: true });
    await expect(claim).toBeVisible();
    await claim.getByLabel("Your handle").fill(`night_${randomBytes(4).toString("hex")}`);
    await expect(claim.getByText("Handle available.")).toBeVisible();
    await claim.getByRole("button", { name: "Claim handle", exact: true }).click();
    await expect(claim).toBeHidden();
    await expect(page).toHaveURL(/\/today$/);
    const nav = page.getByRole("navigation", { name: "Site navigation" });
    await expect(nav.getByRole("link", { name: "Messages" })).toBeVisible();
    await expect(nav.getByRole("link", { name: "You", exact: true })).toBeVisible();
    await expect(nav.getByRole("link", { name: /^Activity/ })).toBeVisible();
  });

  for (const size of [
    { name: "phone", width: 390, height: 844 },
    { name: "desktop", width: 1440, height: 900 },
  ]) {
    test(`a signed-in account with a handle can post without age checks (${size.name})`, async ({ page }) => {
      await page.setViewportSize({ width: size.width, height: size.height });
      await signInPerfAccount(page);
      await page.goto("/social");
      await expect(page.getByRole("button", { name: "Write a post", exact: true })).toBeEnabled();
      await expect(page.getByRole("button", { name: "I'm 18 or over", exact: true })).toHaveCount(0);
    });
  }

  test("friends-only post is visible to a mutual and hidden from a third account", async ({
    browser,
    baseURL,
  }) => {
    const authorContext = await browser.newContext({ baseURL });
    const mutualContext = await browser.newContext({ baseURL });
    const strangerContext = await browser.newContext({ baseURL });
    const authorPage = await authorContext.newPage();
    const mutualPage = await mutualContext.newPage();
    const strangerPage = await strangerContext.newPage();
    const author = await signInPerfAccount(authorPage);
    const mutual = await signInPerfAccount(mutualPage);
    const stranger = await signInPerfAccount(strangerPage);
    const admin = author.admin;
    const users = [author.userId, mutual.userId, stranger.userId];
    const profiles = await admin.from("profiles").select("id, user_id, handle").in("user_id", users);
    expect(profiles.error).toBeNull();
    expect(profiles.data).toHaveLength(3);
    const profile = (userId: string) => {
      const row = profiles.data!.find((item) => item.user_id === userId);
      if (!row) throw new Error("Disposable Social profile missing.");
      return row;
    };
    const authorProfile = profile(author.userId);
    const mutualProfile = profile(mutual.userId);
    const strangerProfile = profile(stranger.userId);
    const body = `Friends-only rehearsal pint ${randomBytes(8).toString("hex")}`;
    const publicBody = `Public rehearsal pint ${randomBytes(8).toString("hex")}`;
    let postId: string | undefined;
    let publicPostId: string | undefined;
    try {
      const follows = await admin.from("follows").insert([
        { follower_id: mutualProfile.id, followee_id: authorProfile.id },
        { follower_id: authorProfile.id, followee_id: mutualProfile.id },
        { follower_id: strangerProfile.id, followee_id: authorProfile.id },
      ]);
      expect(follows.error).toBeNull();
      const post = await admin.from("social_posts").insert({
        author_profile_id: authorProfile.id,
        author_handle: authorProfile.handle,
        kind: "standard",
        visibility: "friends",
        body,
        comment_policy: "open",
        moderation_state: "approved",
        moderated_at: new Date().toISOString(),
      }).select("id").single();
      expect(post.error).toBeNull();
      if (!post.data) throw new Error("Disposable Social post missing.");
      postId = post.data.id;
      const publicPost = await admin.from("social_posts").insert({
        author_profile_id: authorProfile.id,
        author_handle: authorProfile.handle,
        kind: "standard",
        visibility: "public",
        body: publicBody,
        comment_policy: "open",
        moderation_state: "approved",
        moderated_at: new Date().toISOString(),
      }).select("id").single();
      expect(publicPost.error).toBeNull();
      if (!publicPost.data) throw new Error("Disposable public Social post missing.");
      publicPostId = publicPost.data.id;

      const loadFeed = async (page: Page) => {
        const response = page.waitForResponse((reply) => {
          const url = new URL(reply.url());
          return reply.request().method() === "GET" && url.pathname === "/api/social/posts"
            && url.searchParams.get("lane") === "following";
        });
        await page.goto("/social");
        const feed = await response;
        expect(feed.status()).toBe(200);
        const result = await feed.json() as { posts: Array<{ id: string }> };
        await expect(page.getByRole("button", { name: "Refresh posts" })).toBeVisible();
        return result.posts;
      };

      for (const [page, visible] of [
        [mutualPage, true],
        [strangerPage, false],
      ] as const) {
        await page.setViewportSize(VIEWPORT);
        await page.addInitScript(() => {
          localStorage.setItem("pubmax-tour-v1-done", "1");
          sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
        });
        const posts = await loadFeed(page);
        await expect(page.getByText(publicBody)).toBeVisible();
        if (visible) await expect(page.getByText(body)).toBeVisible();
        else await expect(page.getByText(body)).toHaveCount(0);
        expect(posts.some((item) => item.id === postId)).toBe(visible);
      }
      const exposed = await admin.from("social_posts").update({ visibility: "public" }).eq("id", postId);
      expect(exposed.error).toBeNull();
      const publicPosts = await loadFeed(strangerPage);
      expect(publicPosts.some((item) => item.id === postId)).toBe(true);
      await expect(strangerPage.getByText(body)).toBeVisible();
    } finally {
      if (publicPostId) {
        const deleted = await admin.from("social_posts").delete().eq("id", publicPostId);
        if (deleted.error) throw new Error("Disposable public Social post cleanup failed.");
      }
      if (postId) {
        const deleted = await admin.from("social_posts").delete().eq("id", postId);
        if (deleted.error) throw new Error("Disposable Social post cleanup failed.");
      }
      await Promise.all([authorContext.close(), mutualContext.close(), strangerContext.close()]);
    }
  });
});

// Oracle: the authorised crawl preview journey. API doubles replace server
// boundaries. These tests execute the mounted route and its existing Social setup.
test.describe("crawl preview journeys", () => {
  const crewId = "50000000-0000-4000-8000-000000000081";
  const share = "a".repeat(32);
  const path = `/social/crews/${crewId}?share=${share}`;
  const api = `**/api/social/crews/${crewId}`;
  const preview = { kind: "preview", crewId, title: "Shared Thursday crawl", phase: "planning",
    nightArea: "london", startsAt: "2026-12-10T18:30:00.000Z", acceptsRequests: true, joinRequestState: "none" };

  test.beforeEach(async ({ page }) => {
    await page.setViewportSize(VIEWPORT);
    await seedSession(page, E2E_AUTH_USER_ID, "crawl-preview@example.test");
    await page.addInitScript(() => {
      localStorage.setItem("pubmax-tour-v1-done", "1");
      sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
    });
  });

  test("a shared guest cancels a request, retries a failure, and can ask again", async ({ page }) => {
    const access: SocialAccessMock = { state: "verified", handle: "night_owl" };
    await installSocialOpenBoundary(page, E2E_AUTH_USER_ID, access, true);
    await page.route(`${api}/public?*`, (route) => route.fulfill({ json: preview }));
    await page.route(`${api}?*`, (route) => route.fulfill({ json: preview }));
    const writes: Array<{ method: string; key: string | undefined }> = [];
    let failCancel = true;
    await page.route(`${api}/join-requests?*`, async (route) => {
      const request = route.request();
      expect(new URL(request.url()).searchParams.get("share")).toBe(share);
      expect(request.headers()["authorization"]).toMatch(/^Bearer /);
      expect(request.headers()["content-type"]).toBe("application/json");
      expect(request.postDataJSON()).toEqual({});
      writes.push({ method: request.method(), key: request.headers()["idempotency-key"] });
      if (request.method() === "DELETE" && failCancel) {
        failCancel = false;
        await route.fulfill({ status: 503, json: { error: "Cancellation unavailable" } });
      } else {
        await route.fulfill({ json: { code: request.method() === "DELETE" ? "cancelled" : "requested", replayed: false } });
      }
    });
    await page.goto(path);
    await page.getByRole("button", { name: "Ask to join", exact: true }).click();
    await page.getByRole("button", { name: "Send request" }).click();
    await expect(page.getByRole("status").filter({ hasText: /place is pending/ })).toBeVisible();
    await page.getByRole("button", { name: "Cancel request" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Cancellation unavailable" })).toBeVisible();
    await page.getByRole("button", { name: "Cancel request" }).click();
    await expect(page.getByRole("button", { name: "Ask to join", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Ask to join", exact: true }).click();
    await page.getByRole("button", { name: "Send request" }).click();
    await expect(page.getByRole("status").filter({ hasText: /place is pending/ })).toBeVisible();
    expect(writes.map((write) => write.method)).toEqual(["POST", "DELETE", "DELETE", "POST"]);
    for (const write of writes) expect(write.key?.length).toBeGreaterThanOrEqual(16);
    expect(writes[1].key).toBe(writes[2].key);
    expect(new Set(writes.map((write) => write.key)).size).toBe(3);
  });

  for (const publicStatus of [200, 404]) {
    test(`a handle claimed on the crawl page recovers with public status ${publicStatus}`, async ({ page }) => {
      const access: SocialAccessMock = { state: "onboarding_required", handle: null };
      await installSocialOpenBoundary(page, E2E_AUTH_USER_ID, access, false);
      await page.route(`${api}/public*`, (route) => route.fulfill({ status: publicStatus,
        json: publicStatus === 200 ? preview : { code: "SOCIAL_CREW_NOT_FOUND" } }));
      await page.route(`${api}?*`, (route) => route.fulfill(access.state === "verified"
        ? { json: preview }
        : { status: 403, json: { code: "SOCIAL_ONBOARDING_REQUIRED" } }));
      const destination = publicStatus === 404
        ? `/social/crews/${crewId}?invitation=60000000-0000-4000-8000-000000000081`
        : path;
      await page.goto(destination);
      if (publicStatus === 200) {
        await expect(page.getByRole("heading", { name: preview.title })).toBeVisible();
        await page.getByRole("button", { name: "Ask to join", exact: true }).click();
        await page.getByRole("button", { name: "Send request" }).click();
      } else {
        await expect(page.getByRole("heading", { name: "Create your handle" })).toBeVisible();
        await page.getByRole("link", { name: "Create handle" }).click();
      }
      await page.getByLabel("Your handle").fill("night_owl");
      await expect(page.getByText("Handle available.")).toBeVisible();
      await page.getByRole("button", { name: "Claim handle", exact: true }).click();
      await expect(page.getByRole("heading", { name: preview.title })).toBeVisible();
      await expect(page.getByRole("heading", { name: "Choose a handle to use Social." })).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Ask to join", exact: true })).toBeVisible();
    });
  }
});
