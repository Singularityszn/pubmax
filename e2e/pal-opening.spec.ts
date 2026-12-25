import { expect, test } from "@playwright/test";
import { ACCOUNTS, installAuthDoubles, readDeviceIdentity, seedSignedIn } from "./helpers/authDoubles";

const greeting = 'Hi, I\'m Ripley. You told me: "I visited The Crown on 10 October 2026, drank Camden Hells and spent £26.80 in total." Something similar tonight?';
const generic = "Hi. What kind of night are you planning?";
const body = (answer: string, conversationId = "conv_openingtest1") => ({ answer, cards: [], proposals: [], sources: [], conversationId });
const fieldName = "Where, how many, what budget";

test("a delayed opening keeps a draft intact and cannot overwrite a question or its answer", async ({ page }) => {
  await installAuthDoubles(page);
  await seedSignedIn(page, "A");
  let release!: () => void;
  const delayed = new Promise<void>(resolve => { release = resolve; });
  let reading = false;
  let openingDelivered = false;
  let releaseAnswer!: () => void;
  const answerPending = new Promise<void>(resolve => { releaseAnswer = resolve; });
  await page.route("**/api/pub-pal/chat", async route => {
    if (route.request().method() === "GET") {
      reading = true;
      await delayed;
      await route.fulfill({ json: body(greeting) });
      openingDelivered = true;
    } else {
      await answerPending;
      await route.fulfill({ json: body("Your question has its own answer.", "conv_questiontest1") });
    }
  });
  await page.goto("/pal/chat");
  await expect.poll(() => reading).toBe(true);
  const field = page.getByRole("textbox", { name: fieldName });
  await field.fill("Four pubs in Soho");
  await expect(field).toHaveValue("Four pubs in Soho");
  await page.getByRole("button", { name: "Ask", exact: true }).click();
  await expect(page.locator(".palChatBubble--pending")).toBeVisible();
  release();
  await expect.poll(() => openingDelivered).toBe(true);
  await expect(page.getByText(greeting, { exact: true })).toHaveCount(0);
  await expect(page.locator(".palChatBubble--pending")).toBeVisible();
  releaseAnswer();
  await expect(page.getByText("Your question has its own answer.", { exact: true })).toBeVisible();
  await expect(page.locator(".palChatRow--user")).toHaveCount(1);
});

test("an account change retires a delayed opening without leaking the previous report", async ({ page }) => {
  const auth = await installAuthDoubles(page);
  await seedSignedIn(page, "A");
  await page.goto("/today");
  await expect.poll(async () => (await readDeviceIdentity(page)).handle).toBe(ACCOUNTS.A.handle);
  await auth.signedInAs("B");
  await page.goto("/today");
  await expect.poll(async () => (await readDeviceIdentity(page)).handle).toBe(ACCOUNTS.B.handle);
  await auth.signedInAs("A");
  let release!: () => void;
  const delayed = new Promise<void>(resolve => { release = resolve; });
  let reads = 0;
  await page.route("**/api/pub-pal/chat", async route => {
    reads += 1;
    if (reads === 1) {
      await delayed;
      await route.fulfill({ json: body(greeting) });
    } else await route.fulfill({ json: body(generic, "conv_otherownertest1") });
  });
  await page.goto("/pal/chat");
  await expect.poll(() => reads).toBe(1);
  await page.getByRole("button", { name: /Account options/ }).click();
  await page.locator(".authAccountMenu").getByRole("button", { name: "Switch account", exact: true }).click();
  await page.locator(".authSwitcherRow").filter({ hasText: `@${ACCOUNTS.B.handle}` }).click();
  await expect.poll(async () => (await readDeviceIdentity(page)).handle).toBe(ACCOUNTS.B.handle);
  await expect.poll(() => reads).toBe(2);
  release();
  await expect(page.getByText(generic, { exact: true })).toBeVisible();
  await expect(page.getByText(greeting, { exact: true })).toHaveCount(0);
  await page.getByRole("textbox", { name: fieldName }).fill("My own question");
  await expect(page.getByRole("textbox", { name: fieldName })).toHaveValue("My own question");
});
