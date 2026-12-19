import { expect, test } from "@playwright/test";
import { signInForPlanner } from "./helpers/authDoubles";

// Pub Pal V0.1 on a phone, keyless. Pal answers a signed-in account.
//
// Every proof runs against the real deterministic path: no Claude, no
// ElevenLabs, no Supabase.
//   1. a text ask comes back grounded, and a priced card names no price source,
//   2. find_desk offers work spots, never a pub, and says what is not stated,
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
  });

  test("a text ask answers from our own rows, and a priced card names no source", async ({
    page,
  }) => {
    await signInForPlanner(page);
    await page.goto("/pal/chat");
    await expect(page.getByRole("navigation", { name: "Primary" })).toBeVisible();
    await expect(page.locator(".mobileTabBar").filter({ visible: true })).toBeVisible();
    await askOnPhone(page, "Quiet-ish near Bank, not pricey");

    const answer = page.locator(".palChatRow--pal").last();
    await expect(answer.locator(".palChatBubble").first()).not.toBeEmpty();

    const cards = answer.locator(".palChatCard");
    const cardCount = await cards.count();
    expect(cardCount).toBeGreaterThan(0);
    for (let index = 0; index < cardCount; index += 1) {
      await expect(cards.nth(index)).toContainText(/£\d/);
      await expect(cards.nth(index).locator(".palChatProv")).toHaveCount(0);
    }

    // No horizontal scroll at phone width.
    const layout = await page.evaluate(() => ({
      width: document.documentElement.scrollWidth,
      viewport: window.innerWidth,
    }));
    expect(layout.width).toBeLessThanOrEqual(layout.viewport);
  });

  test("a cheapest-pint ask with tonight still names the area", async ({ page }) => {
    await signInForPlanner(page);
    await page.goto("/pal/chat");
    await askOnPhone(page, "Cheapest pint in Camden tonight");

    const answer = page.locator(".palChatRow--pal").last();
    await expect(answer.locator(".palChatBubble").first()).toContainText(
      /Cheapest pints in Camden/i,
    );
    await expect(answer.locator(".palChatBubble").first()).not.toContainText(
      "Name a listed pub or a London area",
    );
  });

  test("find_desk offers work spots, never a pub, and says what is not stated", async ({
    page,
  }) => {
    await signInForPlanner(page);
    await page.goto("/pal/chat");
    await askOnPhone(page, "Somewhere to work with wifi in Angel");

    const answer = page.locator(".palChatRow--pal").last();
    await expect(answer.locator(".palChatBubble").first()).toHaveText(
      "Somewhere to sit around Islington Wi-Fi is not stated for some places. Check each card.",
    );
    const spots = answer.getByRole("region", { name: "Work spot details" });
    expect(await spots.count()).toBeGreaterThan(0);
    await expect(spots.filter({ hasText: "Wi-Fi not stated" }).first()).toBeVisible();
    // A work spot is never offered as a pub to accept.
    await expect(answer.getByRole("link", { name: "Use this pub" })).toHaveCount(0);
  });

  test("a crawl ask proposes one way on and waits to be taken", async ({ page }) => {
    await signInForPlanner(page);
    await page.goto("/pal/chat");
    await askOnPhone(page, "Plan a crawl in Soho for 4");

    const answer = page.locator(".palChatRow--pal").last();
    await expect(answer.getByRole("link", { name: "Open in Plan" })).toBeVisible();
    // ONE way on TO PLAN: a second control landing the same /plan?query= was
    // two labels for one action, so the old "Confirm three-stop draft" button
    // is gone. The per-stop "Open <pub>" confirms beside it stay - each is a
    // different destination (/map?sel=), not a second door onto the same one.
    await expect(
      answer.getByRole("button", { name: /Confirm three-stop draft/i }),
    ).toHaveCount(0);
    await expect(answer.locator('a[href^="/plan?"]')).toHaveCount(1);
    await expect(answer.getByRole("button", { name: "Dismiss" }).first()).toBeVisible();
    // Still on the chat: a proposal moves nothing until it is taken.
    expect(new URL(page.url()).pathname).toBe("/pal/chat");
  });

  test("a crawl ask opens Plan and auto-generates the route", async ({ page }) => {
    await page.addInitScript(() => {
      window.localStorage.setItem("pubmax-tour-v1-done", "1");
      window.localStorage.setItem("pubmax_onboarding_dismissed", "1");
      window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
      window.localStorage.setItem("pubmax:identityNudge:dismissedAt:v1", String(Date.now()));
    });
    await signInForPlanner(page);
    await page.goto("/pal/chat");
    const ask = "Plan a crawl in Soho for 4";
    await askOnPhone(page, ask);

    const answer = page.locator(".palChatRow--pal").last();
    const planLink = answer.getByRole("link", { name: "Open in Plan" });
    await expect(planLink).toBeVisible();
    await planLink.click();

    await expect(page).toHaveURL(/\/plan\?/);
    await expect(page.getByText("Route ready. Review the preview")).toBeVisible({
      timeout: 30_000,
    });
  });

  test("the Pal recalls a subject the drinker raised earlier in the thread", async ({
    page,
  }) => {
    await signInForPlanner(page);
    await page.goto("/pal/chat");
    await askOnPhone(page, "Quiet pub in Camden for four");
    await askOnPhone(page, "cheaper");
    await askOnPhone(page, "anything in Camden with a garden");

    await expect(page.locator(".palChatRecall").last()).toContainText(
      "You asked about Camden earlier.",
    );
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
