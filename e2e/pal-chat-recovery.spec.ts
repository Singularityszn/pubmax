import { expect, test } from "./helpers/ownClientIp";

import { signInForPlanner } from "./helpers/authDoubles";

test("retrying a failed question preserves a separate unsent draft", async ({ page }) => {
  const failedQuestion = "Hello. Can you help me plan a quiet night in Soho for two?";
  const nextDraft = "Show me alcohol-free choices near Bank.";
  const requests: string[] = [];
  // Pal needs an account: signed out, the composer stays disabled.
  await signInForPlanner(page);
  let releaseRetry: () => void = () => {};
  const retryGate = new Promise<void>((resolve) => { releaseRetry = resolve; });
  await page.route("**/api/pub-pal/chat", async (route) => {
    // A signed-in chat reads its opening line with a GET. Only questions are stubbed.
    if (route.request().method() !== "POST") return route.fallback();
    requests.push((route.request().postDataJSON() as { query: string }).query);
    if (requests.length === 1) {
      await route.fulfill({
        status: 200,
        contentType: "application/x-ndjson; charset=utf-8",
        body: `${JSON.stringify({ type: "error", error: "Couldn't answer that. Try again." })}\n`,
      });
      return;
    }
    await retryGate;
    await route.fulfill({
      status: 200,
      contentType: "application/x-ndjson; charset=utf-8",
      body: `${JSON.stringify({
        type: "final",
        body: { answer: "Tell me your budget for the night.", cards: [], proposals: [], sources: [], status: "empty", toolsUsed: [] },
      })}\n`,
    });
  });
  await page.goto("/pal/chat");
  await expect(page.getByText(/What kind of night are you planning\?$/)).toBeVisible();
  const composer = page.getByRole("textbox", { name: "Where, how many, what budget", exact: true });
  await composer.fill(failedQuestion);
  await page.getByRole("button", { name: "Ask", exact: true }).click();
  const retry = page.getByRole("button", { name: `Ask again: ${failedQuestion}`, exact: true });
  await expect(retry).toBeVisible();
  await composer.fill(nextDraft);
  await retry.click();
  await expect.poll(() => requests).toEqual([failedQuestion, failedQuestion]);
  await expect(retry).toBeDisabled();
  try {
    await expect(composer).toHaveValue(nextDraft);
  } finally {
    releaseRetry();
  }
  await expect(page.getByText("Tell me your budget for the night.", { exact: true })).toBeVisible();
  await expect(composer).toHaveValue(nextDraft);
  await page.getByRole("button", { name: "Ask", exact: true }).click();
  await expect.poll(() => requests).toEqual([failedQuestion, failedQuestion, nextDraft]);
});

test("a session the server refuses offers sign-in again, not a provider retry", async ({ page }) => {
  await signInForPlanner(page);
  await page.route("**/api/pub-pal/chat", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    await route.fulfill({ status: 401, contentType: "application/json", body: JSON.stringify({ error: "Sign in to ask Pub Pal." }) });
  });
  await page.goto("/pal/chat");
  const composer = page.getByRole("textbox", { name: "Where, how many, what budget", exact: true });
  await composer.fill("Quiet pubs in Soho");
  await page.getByRole("button", { name: "Ask", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Your sign-in has ended. Sign in again" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Ask again:/ })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Back to the map", exact: true })).toHaveAttribute("href", "/map");
  await expect(composer).toHaveValue("Quiet pubs in Soho");
  await page.getByRole("button", { name: "Sign in again", exact: true }).click();
  await expect(page).toHaveURL((url) => {
    const destination = new URL(url.searchParams.get("from")!, url.origin);
    return url.pathname === "/login" && destination.pathname === "/pal/chat" && destination.searchParams.get("draft") === "Quiet pubs in Soho";
  });
  await expect(page.getByRole("heading", { name: "Sign in or create your account", exact: true })).toBeVisible();
});
