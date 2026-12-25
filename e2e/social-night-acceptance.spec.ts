import { expect, test, type Page } from "@playwright/test";

import { ACCOUNTS, accessJwt, installAuthDoubles, seedSignedIn } from "./helpers/authDoubles";

// Oracle: the approved social-night intent requires truthful filters, recoverable
// search, account isolation, and a strict composer modal. API doubles are only
// external boundaries. Every assertion drives the shipped browser application.
async function signedIn(page: Page) {
  const auth = await installAuthDoubles(page);
  await seedSignedIn(page, "A");
  await auth.signedInAs("A");
  await page.addInitScript(() => {
    localStorage.setItem("pubmax-tour-v1-done", "1");
    sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
  });
  return auth;
}

async function social(page: Page) {
  await signedIn(page);
  await page.route("**/api/social/access", route => route.fulfill({ json: {
    state: "verified", viewerHandle: "karan", draftScope: "a".repeat(43),
  } }));
  await page.route("**/api/social/posts**", route => route.fulfill({ json: { posts: [], nextCursor: null } }));
  await page.route("**/api/social/interactions**", route => route.fulfill({ json: { items: [], nextCursor: null } }));
  await page.route("**/api/social/outbox", route => route.fulfill({ json: { posts: [] } }));
  await page.route("**/api/social/tags**", route => route.fulfill({ json: { proposals: [], nextCursor: null } }));
}

const crews = ["planning", "live"].map((phase, index) => ({
  kind: "member", crewId: `50000000-0000-4000-8000-00000000000${index + 1}`,
  title: ["Friday in Camden", "Round at the Crown"][index], phase, nightArea: "Camden",
  startsAt: "2026-10-26T18:30:00.000Z",
  viewer: { memberId: "30000000-0000-4000-8000-000000000001", role: "member" },
}));

test("crew phase filters cover complete lists and disappear for incomplete lists", async ({ page }, info) => {
  await social(page);
  let partial = false;
  await page.route("**/api/social/crews", route => route.fulfill({ json: {
    items: crews, nextCursor: partial ? "more-crews" : null,
  } }));
  await page.goto("/social");
  const panel = page.getByRole("region", { name: "Your crews", exact: true });
  await panel.getByRole("button", { name: "Out now, 1 crew", exact: true }).click();
  await expect(panel.getByRole("link")).toHaveCount(1);
  await expect(panel.getByRole("link")).toContainText("Round at the Crown");
  await panel.getByRole("button", { name: "Done, 0 crews", exact: true }).click();
  await expect(panel.getByText("No crews match this filter.")).toBeVisible();
  await panel.getByRole("button", { name: "Show all crews" }).click();
  await expect(panel.getByRole("link")).toHaveCount(2);
  await panel.screenshot({ path: info.outputPath("crew-complete.png") });
  partial = true;
  await page.reload();
  await expect(panel.getByRole("link")).toHaveCount(2);
  await expect(panel.getByRole("group", { name: "Filter your crews" })).toHaveCount(0);
  await panel.screenshot({ path: info.outputPath("crew-incomplete.png") });
});

test("handle search shows loading and refusal, retries, and clears without following", async ({ page }, info) => {
  await social(page);
  let attempts = 0;
  let writes = 0;
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/api/profiles/search?**", async route => {
    attempts += 1;
    if (attempts === 1) {
      await held;
      await route.fulfill({ status: 503, json: { error: "Unavailable" } });
    } else await route.fulfill({ json: { matches: [{ id: "mate-1", handle: "alex", relation: "mates" }] } });
  });
  page.on("request", request => { if (request.method() === "POST" && request.url().endsWith("/follow")) writes += 1; });
  await page.goto("/social");
  // The lane moves from the door to the rail once the session resolves. Type
  // after that move, so the held first request belongs to the field under test.
  await expect(page.getByRole("button", { name: "Write a post", exact: true })).toBeEnabled();
  await page.getByRole("button", { name: "Get your mates on" }).click();
  const panel = page.getByRole("region", { name: "Find your lot", exact: true });
  const field = panel.getByRole("searchbox", { name: "Search handles" });
  await field.fill("al");
  try { await expect(panel.getByText("Looking…", { exact: true })).toBeVisible(); }
  finally { release(); }
  await expect(panel.getByRole("alert")).toContainText("search right now");
  await panel.getByRole("button", { name: "Try search again" }).click();
  await expect(panel.getByRole("link", { name: /alex/ })).toBeVisible();
  await panel.screenshot({ path: info.outputPath("search-recovered.png") });
  await panel.getByRole("button", { name: "Clear", exact: true }).click();
  await expect(field).toHaveValue("");
  await expect(field).toBeFocused();
  await expect(panel.getByRole("link", { name: /alex/ })).toHaveCount(0);
  expect(attempts).toBe(2);
  expect(writes).toBe(0);
});

test("switching accounts clears inbox search and filter without exposing the previous list", async ({ page }, info) => {
  const auth = await signedIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.route("**/api/messages?**", route => {
    const bearer = route.request().headers().authorization;
    const mine = bearer === "Bearer pubmaxx-e2e-access-token-A" || bearer === `Bearer ${accessJwt(ACCOUNTS.A)}`;
    return route.fulfill({ json: { conversations: [{
      id: mine ? "alice-only" : "bob-only", otherHandle: mine ? "maisie" : "erin", unread: mine ? 2 : 0,
    }] } });
  });
  await page.goto("/messages");
  await expect(page.locator('.conversationLink[href="/messages/alice-only"]')).toBeVisible();
  await auth.signedInAs("B");
  await page.reload();
  await expect(page.locator('.conversationLink[href="/messages/bob-only"]')).toBeVisible();
  await page.getByRole("button", { name: "Unread", exact: true }).click();
  await page.getByRole("searchbox", { name: "Search conversations" }).fill("nobody");
  await page.getByRole("button", { name: /Account options/ }).first().click();
  await page.getByRole("button", { name: "Switch account", exact: true }).click();
  await page.locator(".authSwitcherRow").filter({ hasText: `@${ACCOUNTS.A.handle}` }).click();
  await expect(page.getByRole("searchbox", { name: "Search conversations" })).toHaveValue("");
  await expect(page.getByRole("button", { name: "All", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator('.conversationLink[href="/messages/bob-only"]')).toHaveCount(0);
  await expect(page.locator(".conversationLink")).toHaveCount(1);
  await page.screenshot({ path: info.outputPath("inbox-account-switched.png") });
});

test("hiding the author keeps the public projection anonymous and removes pub fields from the composer", async ({ page }, info) => {
  await social(page);
  const at = "2026-10-26T18:00:00.000Z";
  await page.route("**/api/social/posts**", route => route.fulfill({ json: { posts: [{
    id: "hidden-proof", kind: "standard", visibility: "public", nameHidden: true,
    body: "A quiet corner for a catch-up.", area: "camden", venueId: null, venueName: null,
    hashtags: [], commentPolicy: "open", photo: null, moderationState: "approved", featureRequest: null,
    revision: 0, editedAt: null, createdAt: at, updatedAt: at, ownedByViewer: false, author: { handle: null },
  }], nextCursor: null } }));
  await page.goto("/social");
  const post = page.locator(".socialPostCard");
  await expect(post.getByText("a PUBMAXXER", { exact: true })).toBeVisible();
  await expect(post.locator('a[href^="/u/"]')).toHaveCount(0);
  await page.getByRole("button", { name: "Write a post", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "New post", exact: true });
  await dialog.getByRole("combobox", { name: "Visibility", exact: true }).selectOption("private");
  await dialog.getByRole("checkbox", { name: "Hide my name on this post", exact: true }).check();
  await expect(dialog.getByRole("combobox", { name: "Visibility", exact: true })).toHaveValue("public");
  await expect(dialog.getByRole("combobox", { name: "Visibility", exact: true })).toBeDisabled();
  await expect(dialog.getByRole("textbox", { name: "Venue, friends only", exact: true })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("hidden-name-composer.png") });
});
