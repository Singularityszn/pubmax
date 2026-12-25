import { expect, test, type Page } from "@playwright/test";

import { stubSocialAuthProviders } from "./helpers/authDoubles";

// The London rows can change with each build. A fallback centre never answers for a visitor's location.
const WIDTHS = [390, 1280] as const;
// Soho, a short walk from many listed pubs.

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    const text = message.text();
    const url = message.location().url;
    const keylessAuthNoise =
      url.includes("pubmaxx-e2e.supabase.co") ||
      text.includes("wss://pubmaxx-e2e.supabase.co/realtime/");
    if (!keylessAuthNoise) errors.push(text);
  });
  return errors;
}

async function prepare(page: Page, width: number): Promise<void> {
  await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await stubSocialAuthProviders(page);
  await page.addInitScript(() => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.localStorage.setItem("pubmaxx:analytics-consent:v1", "denied");
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
  });
}

for (const width of WIDTHS) {
  test(`with location refused, the fallback answer carries no Guinness line at ${width}px`, async ({
    page,
    context,
  }) => {
    const errors = watchErrors(page);
    await context.clearPermissions();
    await prepare(page, width);

    const response = await page.goto("/near?locate=1");
    expect(response?.status()).toBe(200);

    const cards = page.locator(".nmnCard");
    await expect(cards.first()).toBeVisible({ timeout: 30_000 });
    // The fallback is an area answer, never the located one.
    await expect(page.locator(".nmnFootArea")).toBeVisible();
    await expect(page.locator(".nmnGuinness")).toHaveCount(0);
    await expect(page.getByText(/Cheapest Guinness/)).toHaveCount(0);

    expect(errors).toEqual([]);
  });
}
