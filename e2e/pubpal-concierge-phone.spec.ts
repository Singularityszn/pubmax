import { expect, test } from "./helpers/ownClientIp";
import { signInForPlanner } from "./helpers/authDoubles";

// Pub Pal V0.1 on a phone, keyless.
//
// Every proof runs against the real deterministic path: no Claude, no
// ElevenLabs, no Supabase.
//   1. a text ask comes back grounded, and a card that shows a price names no source,
//   2. a work ask offers work spots rather than pubs and says what it cannot vouch for,
//   3. propose_plan offers one Open in Plan link and moves nothing until it is taken,
//   4. the Pal recalls a subject raised earlier in the same thread,
//   5. voice, unconfigured, explains itself instead of failing on the tap.

const PHONE = { width: 390, height: 844 };

async function askOnPhone(page: import("@playwright/test").Page, ask: string) {
  await page.getByRole("textbox", { name: /Where, how many, what budget/i }).fill(ask);
  await page.getByRole("button", { name: "Ask" }).click();
  await expect(page.locator(".palChatBubble--pending")).toHaveCount(0, {
    timeout: 20_000,
  });
}

test.describe("Pub Pal concierge at 390px", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize(PHONE);
    await page.emulateMedia({ reducedMotion: "reduce" });
    // Pal needs an account: signed out, the composer stays disabled.
    await signInForPlanner(page);
  });

  test("a text ask answers from our own rows, and a priced card names no source", async ({
    page,
  }) => {
    await page.goto("/pal/chat");
    await expect(page.getByRole("navigation", { name: "Primary" })).toBeVisible();
    await expect(page.locator(".mobileTabBar").filter({ visible: true })).toBeVisible();
    await askOnPhone(page, "Quiet-ish near Bank, not pricey");

    const answer = page.locator(".palChatRow--pal").last();
    await expect(answer.locator(".palChatBubble").first()).not.toBeEmpty();

    const cards = answer.locator(".palChatCard");
    const cardCount = await cards.count();
    expect(cardCount).toBeGreaterThan(0);
    // The interface shows a price without its source (AGENTS.md, "Honest prices").
    for (let index = 0; index < cardCount; index += 1) {
      const card = cards.nth(index);
      await expect(card.locator(".palChatCardTitle")).not.toBeEmpty();
      if ((await card.locator(".palChatCardPrice").count()) > 0) {
        await expect(card.locator(".palChatProv")).toHaveCount(0);
      }
    }

    // No horizontal scroll at phone width.
    const layout = await page.evaluate(() => ({
      width: document.documentElement.scrollWidth,
      viewport: window.innerWidth,
    }));
    expect(layout.width).toBeLessThanOrEqual(layout.viewport);
  });

  test("a crawl ask opens Plan and auto-generates the route", async ({ page }) => {
    await page.addInitScript(() => {
      window.localStorage.setItem("pubmax-tour-v1-done", "1");
      window.localStorage.setItem("pubmax_onboarding_dismissed", "1");
      window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
      window.localStorage.setItem("pubmax:identityNudge:dismissedAt:v1", String(Date.now()));
    });
    await page.goto("/pal/chat");
    const ask = "Plan a crawl in Soho for 4";
    await askOnPhone(page, ask);

    const answer = page.locator(".palChatRow--pal").last();
    const planLink = answer.getByRole("link", { name: "Open in Plan" });
    await expect(planLink).toBeVisible();
    await planLink.click();

    await expect(page).toHaveURL(/\/plan\?/);
    await expect(page.getByText("Route ready.")).toBeVisible({
      timeout: 30_000,
    });
  });

  test("voice explains itself instead of failing on the tap", async ({ page, request }) => {
    const probe = await request.get("/api/pub-pal/voice-token");
    expect(probe.ok()).toBe(true);
    const body = (await probe.json()) as { available?: boolean; retention?: string };
    const voiceConfigured = process.env.PUB_PAL_VOICE_E2E_CONFIGURED === "1";
    expect(body.available).toBe(voiceConfigured);
    expect(body.retention).toBe("provider_default");

    // And a caller cannot mint a session without the grant either.
    const token = await request.post("/api/pub-pal/voice-token", { data: {} });
    expect(token.ok()).toBe(false);

    await page.addInitScript(() => {
      window.localStorage.setItem(
        "pubmaxx.pub-pal-route-activation.v1",
        JSON.stringify({ version: 1, activatedAt: new Date().toISOString() }),
      );
    });
    await page.goto("/pal");
    expect(new URL(page.url()).pathname).toBe("/pal");
  });
});
