import { expect, test } from "@playwright/test";

const CONSENT_KEY = "pubmaxx:analytics-consent:v1";
const VIEWPORT = { width: 390, height: 844 };

test.use({ storageState: { cookies: [], origins: [] }, serviceWorkers: "block" });

async function prepareUndecidedConsent(
  page: import("@playwright/test").Page,
  viewport: { width: number; height: number } = VIEWPORT,
) {
  await page.setViewportSize(viewport);
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await page.addInitScript(() => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.localStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.localStorage.removeItem("pubmaxx:analytics-consent:v1");
    window.sessionStorage.removeItem("pubmax:prompt-budget:v1");
    // THE CARD WAITS FOR THE PRODUCT TO ANSWER (lib/consentAnswerMoment.ts).
    // Each test seeds the answer that ends that wait rather than driving a pub
    // sheet open first. The timing rule itself is
    // e2e/consent-after-first-answer.spec.ts, which seeds nothing.
    window.sessionStorage.setItem(
      "pubmax:consent-answer-moment:v1",
      "venue-sheet",
    );
  });
}

// ONE CONSENT CONTROL ON ANY SCREEN, and on the signed-out profile that count
// is ZERO. `/u/you` used to print a second Allow / No thanks pair inside its
// own "On this device" panel while the route rule already withheld the docked
// card, so a stranger met the analytics question twice in one column of copy.
// The pair is gone (components/profile/PubmaxxAccountHub.tsx); the settings
// block is the SIGNED-IN control, where a decision can be reversed, and a
// signed-out reader is caught by the docked card on the next route instead
// (lib/consentSurfaceRoutes.ts, lib/consentAnswerMoment.ts).
const CONSENT_ONCE_VIEWPORTS = [
  { width: 390, height: 844 },
  { width: 1440, height: 900 },
] as const;

for (const viewport of CONSENT_ONCE_VIEWPORTS) {
  test(`/u/you asks for the analytics decision no more than once @${viewport.width}`, async ({ page }) => {
    test.setTimeout(60_000);
    await prepareUndecidedConsent(page, viewport);
    await page.goto("/u/you", { waitUntil: "domcontentloaded" });

    // The account hub is a dynamic import, so its own copy is awaited before
    // anything is called absent: a page checked before the chunk landed would
    // pass this test for the wrong reason.
    await expect(
      page.getByRole("heading", { name: "On this device" }),
    ).toBeVisible({ timeout: 30_000 });

    // Neither control is on this screen: the panel's pair is gone and the
    // route rule withholds the docked card.
    await expect(page.locator("#analytics-settings")).toHaveCount(0);
    await expect(page.getByLabel("Anonymous analytics choice")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Allow", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "No thanks", exact: true })).toHaveCount(0);

    // The ask is DEFERRED rather than lost: nothing is stored here, so the
    // next route still meets an undecided reader.
    await expect
      .poll(() => page.evaluate((key) => localStorage.getItem(key), CONSENT_KEY))
      .toBe(null);
  });

  test(`the docked card still answers on the next route @${viewport.width}`, async ({ page }) => {
    test.setTimeout(60_000);
    await prepareUndecidedConsent(page, viewport);
    await page.goto("/u/you", { waitUntil: "domcontentloaded" });
    await page.goto("/tonight", { waitUntil: "domcontentloaded" });

    const prompt = page.getByLabel("Anonymous analytics choice");
    await expect(prompt).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole("button", { name: "Allow", exact: true })).toHaveCount(1);
    await prompt.getByRole("button", { name: "No thanks" }).click();
    await expect
      .poll(() => page.evaluate((key) => localStorage.getItem(key), CONSENT_KEY))
      .toBe("denied");
  });
}
