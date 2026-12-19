import AxeBuilder from "@axe-core/playwright";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page, type Route } from "@playwright/test";
import { storeThemeChoice } from "./helpers/themeClock";

const POST_ID = "11111111-1111-4111-8111-111111111111";
const E2E_AUTH_STORAGE_KEY = "sb-pubmaxx-e2e-auth-token";
const E2E_AUTH_USER_ID = "00000000-0000-4000-8000-000000000011";
const basePost = {
  id: POST_ID, kind: "standard", visibility: "friends", body: "Original night",
  area: "camden", venueId: "venue-a", venueName: "The Proof Arms", venueProjected: true, hashtags: ["camden"],
  commentPolicy: "open", photo: { mediaId: "22222222-2222-4222-8222-222222222222", altText: "Friends outside" },
  moderationState: "approved", featureRequest: null, revision: 1, editedAt: null,
  mutationVersion: 1,
  createdAt: "2026-08-05T18:00:00.000Z", updatedAt: "2026-08-05T18:00:00.000Z",
  author: { handle: "old-alice" }, ownedByViewer: true,
};

async function seedSocialSession(page: Page): Promise<void> {
  await page.context().addInitScript(({ authStorageKey, userId }) => {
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
          email: "social-composer@example.test",
          app_metadata: {},
          user_metadata: {},
          created_at: "2026-07-29T00:00:00.000Z",
        },
      }),
    );
  }, { authStorageKey: E2E_AUTH_STORAGE_KEY, userId: E2E_AUTH_USER_ID });
  await page.context().route("**/api/identity/handle/current", async (route) => {
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({ handle: "alice-renamed" }),
    });
  });
  await page.context().route("**/api/auth/session", async (route) => {
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({ ok: true }),
    });
  });
  await page.context().route("**/api/identity/onboarding", async (route) => {
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        complete: true,
        handle: "alice-renamed",
        dateOfBirth: "1995-03-21",
      }),
    });
  });
}

async function mockVerified(page: Page) {
  await page.route("**/api/social/access", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ state: "verified", viewerHandle: "alice-renamed", draftScope: "a".repeat(43) }) }));
  await page.route("**/api/social/interactions?**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ items: [], nextCursor: null }) }));
  await page.route("**/api/social/outbox", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ posts: [{ id: "held-1", moderationState: "needs_review", revision: 1, createdAt: "2026-08-05T19:00:00.000Z" }] }) }));
  await page.route("**/api/social/venues?**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ venues: [{ id: "venue-a", name: "The Proof Arms", borough: "Camden" }] }) }));
  await page.route("**/api/social/media/**", (route) => route.fulfill({ status: 404, body: "" }));
}

/**
 * The tag inbox reads four lanes from one route: the photo lanes, and the
 * Pint Drop "With" lanes with kind=with (app/social/SocialTagInbox.tsx). A
 * mock that answers every read alike would put each photo fixture in both.
 */
function isPintDropTagRead(url: string): boolean {
  return new URL(url).searchParams.get("kind") === "with";
}

function fulfillEmptyTagLane(route: Route): Promise<void> {
  return route.fulfill({ contentType: "application/json", body: JSON.stringify({ proposals: [], nextCursor: null }) });
}

test.beforeEach(async ({ page }) => {
  await seedSocialSession(page);
  await page.addInitScript(() => { localStorage.setItem("pubmax-tour-v1-done", "1"); sessionStorage.setItem("pubmax_onboarding_dismissed", "1"); });
});

test("verified composer preserves failed photo draft, removes immediate tags, and recovers stale edit", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockVerified(page);
  let currentPost: Record<string, unknown> = { ...basePost };
  let createAttempts = 0;
  const createKeys: string[] = [];
  let editAttempts = 0;
  const editPayloads: Array<Record<string, unknown>> = [];
  const tagActions: Array<Record<string, unknown>> = [];
  await page.route("**/api/social/tags**", async (route) => {
    if (route.request().method() === "GET") {
      // The Pint Drop tag lanes read the same route with kind=with. This case
      // is about the photo lanes, so the Pint Drop lanes are empty.
      if (isPintDropTagRead(route.request().url())) return fulfillEmptyTagLane(route);
      const approvedLane = new URL(route.request().url()).searchParams.get("lane") === "approved";
      const proposals = approvedLane && tagActions.length === 0 ? [{
        id: "tag-1", postId: POST_ID, mediaId: basePost.photo!.mediaId, authorHandle: "bob",
        state: "approved", visibility: "friends",
        body: "POST BODY MUST STAY PRIVATE",
        photoAltText: "Friends outside", reviewRevision: 4, audienceAtApproval: null,
        createdAt: "2026-08-05T19:00:00.000Z",
      }] : [];
      return route.fulfill({ contentType: "application/json", body: JSON.stringify({ proposals, nextCursor: null }) });
    }
    tagActions.push(await route.request().postDataJSON() as Record<string, unknown>);
    return route.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true }) });
  });
  await page.route("**/api/social/posts?**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ posts: [currentPost], nextCursor: null }) }));
  await page.route(`**/api/social/posts/${POST_ID}`, async (route) => {
    if (route.request().method() === "GET") return route.fulfill({ contentType: "application/json", body: JSON.stringify({ post: {
      ...currentPost,
      body: "Changed in another tab",
      visibility: "private",
      commentPolicy: "locked",
      mutationVersion: 2,
    } }) });
    editAttempts += 1;
    editPayloads.push(route.request().postDataJSON() as Record<string, unknown>);
    if (editAttempts === 1) return route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ code: "EDIT_CONFLICT", error: "Conflict" }) });
    currentPost = editAttempts === 2
      ? { ...currentPost, body: "Changed in another tab", visibility: "private", commentPolicy: "locked", mutationVersion: 3 }
      : { ...currentPost, revision: 2, mutationVersion: 4, editedAt: "2026-08-05T20:01:00.000Z", photo: null };
    return route.fulfill({ contentType: "application/json", body: JSON.stringify({ post: currentPost, audit: { fromMutationVersion: 2, toMutationVersion: 3 } }) });
  });
  await page.route("**/api/social/posts", async (route) => {
    createAttempts += 1;
    createKeys.push(route.request().headers()["idempotency-key"] ?? "");
    if (createAttempts === 1) return route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "Moderation unavailable" }) });
    if (createAttempts === 2) return route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ code: "IDEMPOTENCY_CONFLICT", error: "Request key conflict" }) });
    return route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify({ post: { ...currentPost, id: "created-1", moderationState: "approved" } }) });
  });

  await page.goto("/social");
  await expect(page.getByText("Unpublished")).toBeVisible();
  const photoTags = page.getByRole("region", { name: "Photo tags", exact: true });
  await expect(photoTags.getByRole("img", { name: "Friends outside" })).toBeVisible();
  await expect(photoTags.getByText("Friends audience", { exact: true })).toBeVisible();
  await expect(page.getByText("POST BODY MUST STAY PRIVATE", { exact: true })).toHaveCount(0);
  await expect(photoTags.getByRole("button", { name: "Approve", exact: true })).toHaveCount(0);
  await photoTags.getByRole("button", { name: "Remove tag", exact: true }).click();
  await expect(photoTags).toHaveCount(0);
  expect(tagActions).toEqual([{ proposalId: "tag-1", action: "withdraw" }]);

  await page.getByRole("button", { name: "Write a post", exact: true, disabled: false }).click();
  let dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("textbox", { name: "Write post", exact: true })).toBeFocused();
  await dialog.getByRole("textbox", { name: "Write post", exact: true }).fill("Photo draft survives reload");
  const venueCombobox = dialog.getByRole("combobox", { name: "Venue, friends only" });
  await venueCombobox.fill("Proof");
  await expect(venueCombobox).toHaveAttribute("aria-expanded", "true");
  await expect(dialog.getByRole("listbox", { name: "Venue results" })).toBeVisible();
  await expect(dialog.getByRole("status")).toContainText("1 venue found");
  await venueCombobox.press("ArrowDown");
  await venueCombobox.press("Enter");
  await expect(dialog.getByLabel("Selected venue")).toContainText("The Proof Arms");
  await dialog.getByLabel("Post type").selectOption("feature_request");
  await dialog.getByLabel("Add photo", { exact: true }).setInputFiles({ name: "proof.jpg", mimeType: "image/jpeg", buffer: Buffer.from([0xff, 0xd8, 0xff, 0xd9]) });
  await expect(dialog.getByRole("img", { name: "Selected photo preview" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Remove selected photo" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Post", exact: true })).toBeDisabled();
  await dialog.getByLabel("Photo description").fill("Friends outside The Proof Arms");
  await dialog.getByLabel("Person tags", { exact: true }).fill("bob");
  await dialog.getByRole("button", { name: "Post", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("Moderation unavailable");
  await expect(dialog.getByRole("alert")).toBeFocused();
  expect((await dialog.getByRole("alert").boundingBox())?.y).toBeLessThan(220);
  await expect(async () => {
    const saved = await page.evaluate(() => localStorage.getItem(`pubmaxx:social-composer:v1:${"a".repeat(43)}:new`));
    expect(saved && JSON.parse(saved)).toMatchObject({ body: "Photo draft survives reload", altText: "Friends outside The Proof Arms", tagHandles: "bob" });
  }).toPass();
  await page.reload();
  await page.getByRole("button", { name: "Write a post", exact: true, disabled: false }).click();
  dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("textbox", { name: "Write post", exact: true })).toHaveValue("Photo draft survives reload");
  await expect(dialog.getByLabel("Photo description")).toBeVisible();
  await expect(dialog.getByLabel("Photo description")).toHaveValue("Friends outside The Proof Arms");
  await dialog.getByRole("textbox", { name: "Write post", exact: true }).fill("Photo draft changed after failure");
  await dialog.getByRole("button", { name: "Post", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("Your draft is still here");
  await expect(dialog.getByRole("button", { name: "Load latest" })).toHaveCount(0);
  await expect(dialog.getByRole("textbox", { name: "Write post", exact: true })).toHaveValue("Photo draft changed after failure");
  await expect(dialog.getByLabel("Photo description")).toHaveValue("Friends outside The Proof Arms");
  await dialog.getByRole("button", { name: "Post", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(createKeys).toHaveLength(3);
  expect(createKeys[0]).toBe(createKeys[1]);
  expect(createKeys[2]).not.toBe(createKeys[1]);

  await page.getByRole("button", { name: "Write a post", exact: true, disabled: false }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox", { name: "Write post", exact: true }).fill("Text-only post");
  await dialog.getByRole("button", { name: "Post", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(createAttempts).toBe(4);
  expect(createKeys[3]).not.toBe(createKeys[2]);

  await page.getByRole("button", { name: "Edit post" }).click();
  dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Selected venue")).toContainText("The Proof Arms");
  await expect(dialog.getByRole("button", { name: "Remove venue" })).toBeVisible();
  await expect(dialog.getByLabel("Photo description")).toHaveValue("Friends outside");
  await dialog.getByLabel("Add photo", { exact: true }).setInputFiles({ name: "replacement.jpg", mimeType: "image/jpeg", buffer: Buffer.from([0xff, 0xd8, 0xff, 0xd9]) });
  await expect(dialog.getByRole("img", { name: "Selected photo preview" })).toBeVisible();
  await dialog.getByRole("button", { name: "Remove selected photo" }).click();
  await expect(dialog.getByRole("img", { name: "Friends outside" })).toBeVisible();
  await expect(dialog.getByLabel("Photo description")).toHaveValue("Friends outside");
  await dialog.getByLabel("Photo description").fill("Corrected friends outside");
  await dialog.getByRole("textbox", { name: "Write post", exact: true }).fill("Edited draft survives");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Post changed. Your draft is still here.");
  await expect(dialog.getByRole("alert")).toBeFocused();
  expect((await dialog.getByRole("button", { name: "Load latest" }).boundingBox())?.height).toBeGreaterThanOrEqual(44);
  await dialog.getByRole("button", { name: "Load latest" }).click();
  await expect(dialog.getByText("Latest post loaded. Review it before saving.")).toBeVisible();
  await expect(dialog.getByRole("textbox", { name: "Write post", exact: true })).toHaveValue("Changed in another tab");
  await expect(dialog.getByLabel("Visibility")).toHaveValue("private");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Changed in another tab")).toBeVisible();
  expect(editPayloads[1]).toMatchObject({ expectedMutationVersion: 2, body: "Changed in another tab", visibility: "private", commentPolicy: "locked" });
  await page.getByRole("button", { name: "Edit post" }).click();
  dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("textbox", { name: "Write post", exact: true })).toHaveValue("Changed in another tab");
  await expect(dialog.getByLabel("Selected venue")).toBeVisible();
  await expect(dialog.getByLabel("Photo description")).toHaveValue("Friends outside");
  await dialog.getByRole("button", { name: "Remove photo" }).click();
  await dialog.getByRole("button", { name: "Save" }).click();
  await page.getByRole("button", { name: "Edit post" }).click();
  dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Photo description")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Edit post" })).toBeFocused();
});

test("account-bound drafts isolate text and photo while two tabs warn", async ({ context, page }) => {
  let scope = "a".repeat(43);
  await context.route("**/api/social/access", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ state: "verified", viewerHandle: "alice", draftScope: scope }) }));
  await context.route("**/api/social/interactions?**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ items: [], nextCursor: null }) }));
  await context.route("**/api/social/outbox", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ posts: [] }) }));
  await context.route("**/api/social/tags**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ proposals: [] }) }));
  await context.route("**/api/social/posts?**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ posts: [], nextCursor: null }) }));
  await page.goto("/social"); await page.getByRole("button", { name: "Write a post", exact: true, disabled: false }).click();
  let dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox", { name: "Write post", exact: true }).fill("Alice private draft");
  await dialog.getByLabel("Add photo", { exact: true }).setInputFiles({ name: "alice.jpg", mimeType: "image/jpeg", buffer: Buffer.from([0xff, 0xd8, 0xff, 0xd9]) });
  await dialog.getByLabel("Photo description").fill("Alice photo");
  // The second tab restores what the first one stored: the text on a 300ms
  // debounce into localStorage, the photo into IndexedDB. Wait for both.
  await expect.poll(() => page.evaluate(async (key) => {
    const text = localStorage.getItem(key) ?? "";
    const photo = await new Promise<boolean>((resolve) => {
      const request = indexedDB.open("pubmaxx-social-drafts-v1", 1);
      // Never create the store from here: the composer's own open must run the upgrade.
      request.onupgradeneeded = () => request.transaction?.abort();
      request.onerror = () => resolve(false);
      request.onsuccess = () => {
        const db = request.result;
        try {
          const read = db.transaction("photos").objectStore("photos").get(key);
          read.onsuccess = () => { db.close(); resolve(read.result instanceof File); };
          read.onerror = () => { db.close(); resolve(false); };
        } catch {
          db.close();
          resolve(false);
        }
      };
    });
    return text.includes("Alice private draft") && text.includes("Alice photo") && photo;
  }, `pubmaxx:social-composer:v1:${scope}:new`)).toBe(true);
  const second = await context.newPage(); await second.goto("/social"); await second.getByRole("button", { name: "Write a post", exact: true, disabled: false }).click();
  await expect(second.getByRole("textbox", { name: "Write post", exact: true })).toHaveValue("Alice private draft");
  await expect(second.getByLabel("Photo description")).toHaveValue("Alice photo");
  await expect(page.getByText("This draft is open in another tab.")).toBeVisible();
  await expect(second.getByText("This draft is open in another tab.")).toBeVisible();
  await second.getByRole("button", { name: "Remove selected photo" }).click();
  await expect(second.getByLabel("Photo description")).toHaveCount(0);
  await second.getByRole("button", { name: "Clear draft" }).click();
  await expect(second.getByRole("textbox", { name: "Write post", exact: true })).toHaveValue("");
  await second.reload(); await second.getByRole("button", { name: "Write a post", exact: true, disabled: false }).click();
  await expect(second.getByRole("textbox", { name: "Write post", exact: true })).toHaveValue("");
  await expect(second.getByLabel("Photo description")).toHaveCount(0);
  scope = "b".repeat(43); await second.reload(); await second.getByRole("button", { name: "Write a post", exact: true, disabled: false }).click();
  dialog = second.getByRole("dialog");
  await expect(dialog.getByRole("textbox", { name: "Write post", exact: true })).toHaveValue("");
  await expect(dialog.getByLabel("Photo description")).toHaveCount(0);
});

// Another tab that rewrites an identity key makes this tab ask the access route
// again. The re-check used to drop the page to "checking" first, which
// unmounted an open composer under the reader's hands, so the two-tab draft
// test above flaked whenever the second tab's load changed one of those keys.
// A re-check for the same account now keeps its answer until the new one lands.
test("an identity write in another tab leaves an open composer open", async ({ context, page }) => {
  await context.route("**/api/social/access", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ state: "verified", viewerHandle: "alice", draftScope: "a".repeat(43) }) }));
  await context.route("**/api/social/interactions?**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ items: [], nextCursor: null }) }));
  await context.route("**/api/social/outbox", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ posts: [] }) }));
  await context.route("**/api/social/tags**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ proposals: [] }) }));
  await context.route("**/api/social/posts?**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ posts: [], nextCursor: null }) }));
  await page.goto("/social"); await page.getByRole("button", { name: "Write a post", exact: true, disabled: false }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox", { name: "Write post", exact: true }).fill("Half a post");
  const second = await context.newPage(); await second.goto("/social");
  await expect(second.getByRole("button", { name: "Write a post", exact: true, disabled: false })).toBeVisible();
  // The first tab asks again; read the dialog only after that answer is in.
  const recheck = page.waitForResponse("**/api/social/access");
  await second.evaluate(() => localStorage.setItem("pubmax_handle", "alice-from-the-other-tab"));
  await recheck;
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("textbox", { name: "Write post", exact: true })).toHaveValue("Half a post");
});

test("private visibility and comment policy survive create, owner outbox, and edit", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockVerified(page);
  const privatePost = {
    ...basePost,
    id: "33333333-3333-4333-8333-333333333333",
    visibility: "private",
    commentPolicy: "locked",
    body: "Private plan",
    venueId: null,
    venueName: null,
    venueProjected: false,
    photo: null,
    moderationState: "approved",
    revision: 0,
  };
  const createPayloads: Array<Record<string, unknown>> = [];
  const editPayloads: Array<Record<string, unknown>> = [];
  let outboxPosts: typeof privatePost[] = [];
  await page.route("**/api/social/tags**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ proposals: [] }) }));
  await page.route("**/api/social/posts?**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ posts: [], nextCursor: null }) }));
  await page.route("**/api/social/outbox", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ posts: outboxPosts }) }));
  await page.route("**/api/social/posts", async (route) => {
    createPayloads.push(route.request().postDataJSON() as Record<string, unknown>);
    outboxPosts = [privatePost];
    return route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify({ post: privatePost }) });
  });
  await page.route(`**/api/social/posts/${privatePost.id}`, async (route) => {
    editPayloads.push(route.request().postDataJSON() as Record<string, unknown>);
    return route.fulfill({ contentType: "application/json", body: JSON.stringify({ post: { ...privatePost, body: "Private plan updated", revision: 1 } }) });
  });

  await page.goto("/social");
  await page.getByRole("button", { name: "Write a post", exact: true, disabled: false }).click();
  let dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox", { name: "Write post", exact: true }).fill("Private plan");
  await dialog.getByLabel("Visibility").selectOption("private");
  await dialog.getByRole("button", { name: "Post", exact: true }).click();

  const outbox = page.getByRole("region", { name: "Your posts" });
  await expect(outbox.getByText("Private", { exact: true })).toBeVisible();
  await expect(outbox.getByText("Unpublished")).toHaveCount(0);
  await expect(outbox.getByText("Private plan", { exact: true })).toBeVisible();
  expect(createPayloads[0]).toMatchObject({ visibility: "private", commentPolicy: "open" });

  await page.getByRole("button", { name: "Edit private post" }).click();
  dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Visibility")).toHaveValue("private");
  await dialog.getByRole("textbox", { name: "Write post", exact: true }).fill("Private plan updated");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect.poll(() => editPayloads[0]).toMatchObject({ visibility: "private", commentPolicy: "locked" });

  await page.getByRole("button", { name: "Write a post", exact: true, disabled: false }).click();
  dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Visibility").locator("option")).toHaveText(["Private", "Friends", "Public"]);
  // Posts take no comments yet, so the composer offers no Comments setting.
  await expect(dialog.getByLabel("Comments")).toHaveCount(0);
});

test("owner outbox pages older posts without duplicates and labels approved visibility", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await mockVerified(page);
  await page.route("**/api/social/tags**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ proposals: [], nextCursor: null }) }));
  await page.route("**/api/social/posts?**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ posts: [], nextCursor: null }) }));

  const friendsPost = { ...basePost, id: "77777777-7777-4777-8777-777777777777", body: "Friends first page", visibility: "friends" };
  const publicPost = { ...basePost, id: "88888888-8888-4888-8888-888888888888", body: "Public second page", visibility: "public", createdAt: "2026-08-05T17:00:00.000Z" };
  const privatePost = { ...basePost, id: "99999999-9999-4999-8999-999999999999", body: "Private older post", visibility: "private", createdAt: "2026-08-05T16:00:00.000Z" };
  let pageTwoAttempts = 0;
  await page.route("**/api/social/outbox**", async (route) => {
    const cursor = new URL(route.request().url()).searchParams.get("cursor");
    if (!cursor) {
      return route.fulfill({ contentType: "application/json", body: JSON.stringify({ posts: [friendsPost], nextCursor: "page-2" }) });
    }
    pageTwoAttempts += 1;
    await new Promise((resolve) => setTimeout(resolve, 500));
    if (pageTwoAttempts === 1) {
      return route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "Unavailable" }) });
    }
    return route.fulfill({ contentType: "application/json", body: JSON.stringify({ posts: [friendsPost, publicPost, privatePost], nextCursor: null }) });
  });

  await page.goto("/social");
  const outbox = page.getByRole("region", { name: "Your posts" });
  await expect(outbox.getByText("Friends", { exact: true })).toBeVisible();
  const loadMore = outbox.getByRole("button", { name: "Load more" });
  expect((await loadMore.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  if (process.env.PW_SOCIAL_COMPOSER_PROOF === "1") {
    await page.waitForTimeout(1_000);
    await page.evaluate(() => document.getAnimations().forEach((animation) => animation.cancel()));
    await page.evaluate(() => new Promise<void>((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    }));
    const directory = join(process.cwd(), "artifacts/proof/social-composer");
    mkdirSync(directory, { recursive: true });
    await page.screenshot({ animations: "disabled", fullPage: false });
    await page.screenshot({
      path: join(directory, "390-light-outbox-load-more-final.png"),
      animations: "disabled",
      fullPage: false,
    });
  }
  await loadMore.click();
  await expect(loadMore).toHaveAttribute("aria-busy", "true");
  await expect(outbox.getByRole("alert")).toHaveText("Older posts are unavailable right now.");
  await loadMore.click();
  await expect(outbox.getByText("Public", { exact: true })).toBeVisible();
  await expect(outbox.getByText("Private", { exact: true })).toBeVisible();
  await expect(outbox.getByText("Friends first page", { exact: true })).toHaveCount(1);
  await expect(outbox.getByText("Private older post", { exact: true })).toBeVisible();
  if (process.env.PW_SOCIAL_COMPOSER_PROOF === "1") {
    // Force Chromium to rebuild its mobile compositor surface after the outbox
    // grows. Without the resize, a screenshot can retain clipped tiles from the
    // shorter first-page frame even after layout and animations have settled.
    await page.setViewportSize({ width: 391, height: 844 });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(1_000);
    await page.evaluate(() => document.getAnimations().forEach((animation) => animation.cancel()));
    await page.evaluate(() => new Promise<void>((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    }));
    const directory = join(process.cwd(), "artifacts/proof/social-composer");
    mkdirSync(directory, { recursive: true });
    await page.screenshot({ animations: "disabled", fullPage: false });
    await page.screenshot({
      path: join(directory, "390-light-outbox-pagination-final.png"),
      animations: "disabled",
      fullPage: false,
    });
  }
  await outbox.getByRole("button", { name: "Edit private post" }).click();
  await expect(page.getByRole("dialog").getByRole("textbox", { name: "Write post", exact: true })).toHaveValue("Private older post");
});

test("immediate photo tags support pagination and removal without an approval step", async ({ page }) => {
  await mockVerified(page);
  await page.route("**/api/social/posts?**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ posts: [], nextCursor: null }) }));
  await page.route("**/api/social/outbox", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ posts: [], nextCursor: null }) }));
  const actions: Array<Record<string, unknown>> = [];
  const cee = {
    id: "55555555-5555-4555-8555-555555555555", postId: POST_ID,
    mediaId: basePost.photo!.mediaId, authorHandle: "cee", state: "approved",
    visibility: "friends", photoAltText: "Friends outside", reviewRevision: 1,
    audienceAtApproval: null, createdAt: "2026-08-05T19:00:00.000Z",
  };
  const dee = {
    ...cee, id: "66666666-6666-4666-8666-666666666666", authorHandle: "dee",
    mediaId: null, photoAltText: null,
  };
  await page.route("**/api/social/tags**", async (route) => {
    if (route.request().method() === "GET") {
      if (isPintDropTagRead(route.request().url())) return fulfillEmptyTagLane(route);
      const url = new URL(route.request().url());
      const removed = actions.some((action) => action.proposalId === dee.id);
      return route.fulfill({ contentType: "application/json", body: JSON.stringify({
        proposals: url.searchParams.get("cursor") && !removed ? [cee, dee] : [cee],
        nextCursor: url.searchParams.has("cursor") || removed ? null : "tags-next",
      }) });
    }
    actions.push(route.request().postDataJSON() as Record<string, unknown>);
    return route.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true }) });
  });

  await page.goto("/social");
  const photoTags = page.getByRole("region", { name: "Photo tags", exact: true });
  await expect(photoTags.getByText("@cee", { exact: true })).toBeVisible();
  await expect(photoTags.getByRole("button", { name: "Approve", exact: true })).toHaveCount(0);
  await photoTags.getByRole("button", { name: "Load more", exact: true }).click();
  const detachedTag = photoTags.getByRole("article").filter({ hasText: "@dee" });
  await expect(detachedTag).toBeVisible();
  await expect(detachedTag.getByRole("img")).toHaveCount(0);
  await expect(photoTags.getByText("@cee", { exact: true })).toHaveCount(1);
  await detachedTag.getByRole("button", { name: "Remove tag", exact: true }).click();
  await expect(detachedTag).toHaveCount(0);
  await expect(photoTags.getByText("@cee", { exact: true })).toBeVisible();
  expect(actions).toEqual([{ proposalId: dee.id, action: "withdraw" }]);
});

test("immediate tag lanes recover failed reads and preserve removal controls", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockVerified(page);
  await page.route("**/api/social/posts?**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ posts: [], nextCursor: null }) }));
  await page.route("**/api/social/outbox", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ posts: [], nextCursor: null }) }));
  const photoTag = {
    id: "44444444-4444-4444-8444-444444444444", postId: POST_ID,
    mediaId: basePost.photo!.mediaId, authorHandle: "bob", state: "approved",
    visibility: "friends", photoAltText: "Friends outside", reviewRevision: 1,
    audienceAtApproval: null, createdAt: "2026-08-05T19:00:00.000Z",
  };
  const pintDropTag = {
    id: "77777777-7777-4777-8777-777777777777", subject: "drop", dropId: "drop-1",
    taggerHandle: "dan", venueId: null, venueName: null, state: "approved",
  };
  const actions: Array<Record<string, unknown>> = [];
  let photoRead: "unavailable" | "network-failure" | "ready" | "empty" = "unavailable";
  await page.route("**/api/social/tags**", async (route) => {
    if (route.request().method() === "POST") {
      const action = route.request().postDataJSON() as Record<string, unknown>;
      actions.push(action);
      if (action.proposalId === photoTag.id) photoRead = "network-failure";
      return route.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true }) });
    }
    if (isPintDropTagRead(route.request().url())) {
      return route.fulfill({ contentType: "application/json", body: JSON.stringify({
        proposals: actions.some((action) => action.proposalId === pintDropTag.id) ? [] : [pintDropTag], nextCursor: null,
      }) });
    }
    if (photoRead === "unavailable") return route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "Unavailable" }) });
    if (photoRead === "network-failure") return route.abort("connectionrefused");
    return route.fulfill({ contentType: "application/json", body: JSON.stringify({ proposals: photoRead === "ready" ? [photoTag] : [], nextCursor: null }) });
  });

  await page.goto("/social");
  const photoTags = page.getByRole("region", { name: "Photo tags", exact: true });
  const pintDropTags = page.getByRole("region", { name: "Pint Drop tags", exact: true });
  await expect(photoTags.getByRole("alert")).toHaveText("Photo tags are unavailable right now.");
  await expect(pintDropTags.getByText("@dan")).toBeVisible();
  await expect(pintDropTags.getByRole("alert")).toHaveCount(0);
  await expect(pintDropTags.getByRole("button", { name: "Remove tag", exact: true })).toBeVisible();
  const retry = photoTags.getByRole("button", { name: "Retry photo tags", exact: true });
  expect((await retry.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  const failedPhotoRead = () => page.waitForEvent("requestfailed", (request) => {
    const url = new URL(request.url());
    return request.method() === "GET" && url.pathname === "/api/social/tags"
      && !isPintDropTagRead(request.url()) && url.searchParams.get("lane") === "approved";
  });
  photoRead = "network-failure";
  const initialFailure = failedPhotoRead();
  await retry.click();
  await initialFailure;
  await expect(photoTags.getByRole("alert")).toBeVisible();
  photoRead = "ready";
  await retry.click();
  await expect(photoTags.getByText("@bob")).toBeVisible();
  const removalFailure = failedPhotoRead();
  await photoTags.getByRole("button", { name: "Remove tag", exact: true }).click();
  await removalFailure;
  await expect(photoTags.getByRole("alert")).toHaveText("Photo tags are unavailable right now.");
  await expect(photoTags.getByRole("button", { name: "Remove tag", exact: true })).toBeVisible();
  photoRead = "empty";
  await retry.click();
  await expect(photoTags).toHaveCount(0);
  await expect(pintDropTags.getByText("@dan")).toBeVisible();
  await pintDropTags.getByRole("button", { name: "Remove tag", exact: true }).click();
  await expect(pintDropTags).toHaveCount(0);
  expect(actions).toEqual([
    { proposalId: photoTag.id, action: "withdraw" },
    { kind: "with", proposalId: pintDropTag.id, action: "withdraw" },
  ]);
});

for (const theme of ["light", "dark"] as const) {
  test(`the composer passes keyboard and axe at 390px in ${theme} mode`, async ({ page }) => {
    await storeThemeChoice(page, theme);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await mockVerified(page);
    await page.route("**/api/social/tags**", (route) => route.fulfill({ json: { proposals: [] } }));
    await page.route("**/api/social/posts?**", (route) => route.fulfill({ json: { posts: [basePost], nextCursor: null } }));
    await page.goto("/social");
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    const trigger = page.getByRole("button", { name: "Write a post", exact: true, disabled: false });
    await trigger.click();
    const dialog = page.getByRole("dialog");
    const audit = () => new AxeBuilder({ page }).include(".socialComposer").analyze();
    const input = dialog.getByRole("textbox", { name: "Write post", exact: true });
    await expect(input).toBeFocused();
    expect((await audit()).violations).toEqual([]);
    await input.fill("Meet outside the station?");
    const venue = dialog.getByRole("combobox", { name: "Venue, friends only" });
    await venue.fill("Proof");
    await expect(venue).toHaveAttribute("aria-expanded", "true");
    await venue.press("ArrowDown");
    await venue.press("Enter");
    await dialog.getByRole("slider", { name: "Score The Proof Arms" }).press("ArrowRight");
    await expect(dialog.getByRole("button", { name: "No score", exact: true })).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Post", exact: true })).toBeEnabled();
    expect((await audit()).violations).toEqual([]);
    const focusableCount = await dialog.locator('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [href], [tabindex]:not([tabindex="-1"])').count();
    for (let index = 0; index < focusableCount + 2; index += 1) await page.keyboard.press("Tab");
    expect(await dialog.evaluate((element) => element.contains(document.activeElement))).toBe(true);
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(trigger).toBeFocused();
  });
}
