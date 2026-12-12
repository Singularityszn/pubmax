import { expect, test } from "@playwright/test";
import { installPalChatFixture, PAL_ANSWER } from "./helpers/palChatFixture";
import { installAuthDoubles, seedSignedIn } from "./helpers/authDoubles";

// A typed Pub Pal answer that arrives as an NDJSON stream (lib/palChatStream.ts)
// lands as the same answer bubble and cards as the JSON body. The route is
// stubbed, because the real stream needs the ElevenLabs agent and a sign-in.
// The progressive case, text before the cards, is pinned in
// __tests__/palChatStreaming.test.ts and proved against the real agent in the PR.

const PHONE = { width: 390, height: 844 };

test("a streamed answer lands as one bubble with its cards", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await installAuthDoubles(page);
  await seedSignedIn(page, "A");
  const accepts: string[] = [];
  await installPalChatFixture(page, accepts);

  await page.goto("/pal/chat");
  await page.getByRole("textbox", { name: /Where, how many, what budget/i }).fill("cheapest pint in Soho");
  await page.getByRole("button", { name: "Ask" }).click();

  const bubbles = page.locator(".palChatRow--pal .palChatBubble");
  await expect(bubbles).toHaveCount(2);
  await expect(bubbles.nth(0)).toContainText("What kind of night are you planning?");
  await expect(bubbles.nth(1)).toHaveText(PAL_ANSWER);
  await expect(page.locator(".palChatBubble--pending")).toHaveCount(0);
  await expect(page.getByTestId("pal-streaming-answer")).toHaveCount(0);
  await expect(page.locator(".palChatCard")).toHaveCount(1);
  expect(accepts).toEqual(["application/x-ndjson"]);
});
