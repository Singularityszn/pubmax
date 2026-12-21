import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

import { ACCOUNTS, installAuthDoubles, seedSignedIn } from "./helpers/authDoubles";
import { storeThemeChoice } from "./helpers/themeClock";

test("looking through the inbox cannot mark a conversation read", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const auth = await installAuthDoubles(page, { analyticsConsent: "denied" });
  await seedSignedIn(page, "A");
  await auth.signedInAs("A");
  const when = new Date().toISOString();
  await page.route("**/api/messages?**", (route) => route.fulfill({ json: { conversations: [{
    id: "c1", kind: "direct", otherHandle: "karansznx", lastBody: "See you there", lastAt: when, lastFromMe: false, unread: 1,
  }] } }));
  const reads: string[] = [];
  await page.route("**/api/messages/c1**", (route) => {
    reads.push(route.request().method());
    return route.fulfill({ json: { messages: [{
      id: "m1", conversationId: "c1", senderHandle: "karansznx", body: "See you there", createdAt: when, read: true, flagged: false,
    }] } });
  });
  await page.goto("/messages");
  const conversation = page.locator('a.conversationLink[href="/messages/c1"]');
  await conversation.hover();
  await conversation.focus();
  await page.getByRole("button", { name: "Unread", exact: true }).click();
  await expect(conversation).toBeVisible();
  expect(reads).toEqual([]);
  await conversation.click();
  await expect(page.locator(".messageBubble").first()).toContainText("See you there");
  expect(reads).toContain("GET");
});

test("photo history loads images only when they are nearby", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await storeThemeChoice(page, "light");
  const rows = Array.from({ length: 40 }, (_, index) => ({
    id: `history-${index}`,
    conversationId: "c1",
    senderHandle: "karansznx",
    body: "",
    createdAt: new Date(Date.now() - (40 - index) * 60_000).toISOString(),
    read: true,
    flagged: false,
    attachment: { kind: "photo", url: `/api/messages/c1/media/history-${index}`, width: 2048, height: 1536 },
  }));
  const requests: string[] = [];
  const auth = await installAuthDoubles(page, { analyticsConsent: "denied" });
  await seedSignedIn(page, "A");
  await auth.signedInAs("A");
  await page.addInitScript((handle) => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.localStorage.setItem("pubmax_handle", handle);
  }, ACCOUNTS.A.handle);
  await page.route("**/api/messages?**", (route) => route.fulfill({ json: { conversations: [{
    id: "c1", otherHandle: "karansznx", lastBody: "", lastAt: rows[39].createdAt, lastFromMe: false, unread: 2,
  }] } }));
  await page.route("**/api/messages/c1**", (route) => route.fulfill({ json: { messages: rows } }));
  await page.route("**/api/messages/c1/media/**", async (route) => {
    requests.push(new URL(route.request().url()).pathname);
    await route.fulfill({ path: "e2e/fixtures/bill.jpg", contentType: "image/jpeg" });
  });
  await page.goto("/messages/c1");
  const frames = page.locator(".messagePhotoFigure");
  await expect(frames).toHaveCount(40);
  await expect(frames.last().locator(".messagePhotoButton")).toBeVisible();
  await expect(frames.nth(20).locator(".messagePhotoPending")).toHaveCount(1);
  expect(requests).not.toContain("/api/messages/c1/media/history-20");
  expect(requests.length).toBeLessThanOrEqual(12);
  const photoRequest = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/messages/c1/media/history-20");
  await frames.nth(20).scrollIntoViewIfNeeded();
  expect((await photoRequest).ok()).toBe(true);
  await expect(frames.nth(20).locator(".messagePhotoButton")).toBeVisible();
});

test("all attachment choices are readable and reachable on a small phone", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await storeThemeChoice(page, "light");
  const auth = await installAuthDoubles(page, { analyticsConsent: "denied" });
  await seedSignedIn(page, "A");
  await auth.signedInAs("A");
  await page.route("**/api/messages?**", (route) => route.fulfill({ json: { conversations: [] } }));
  await page.route("**/api/messages/c1**", (route) => route.fulfill({ json: {
    messages: [], conversation: { kind: "direct", members: [ACCOUNTS.A.handle, ACCOUNTS.B.handle] },
  } }));
  await page.goto("/messages/c1");
  await page.getByRole("button", { name: "Add an attachment" }).click();
  const poll = page.getByRole("button", { name: "Start a poll" });
  await expect(poll).toBeVisible();
  const contrast = await new AxeBuilder({ page }).include(".messageAttachSheet").withRules(["color-contrast"]).analyze();
  expect(contrast.violations).toEqual([]);
  await poll.click();
  await expect(page.getByRole("textbox", { name: "Question" })).toBeVisible();
});
