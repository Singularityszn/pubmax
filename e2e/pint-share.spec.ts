import { expect, test, type Page } from "./helpers/routeTeardown";

import { stubSocialAuthProviders } from "./helpers/authDoubles";

// "Share this pint" (P2-C, docs/rules/app-landing-city-and-listing-pages.md):
// one quiet action on the /near top answer, a price with internal evidence, and a link whose preview is that pub's own pint card.

test.setTimeout(60_000);

async function prepareReturningVisitor(page: Page): Promise<void> {
  await page.clock.setFixedTime(new Date("2026-11-22T12:00:00.000Z"));
  await stubSocialAuthProviders(page);
  await page.addInitScript(() => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.localStorage.setItem("pubmaxx:analytics-consent:v1", "denied");
    // No OS sheet in this browser, so the clipboard fallback is what runs.
    Object.defineProperty(navigator, "share", { value: undefined, configurable: true });
  });
}

test("the /near top answer shares a priced pub page with a map link", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.setViewportSize({ width: 390, height: 844 });
  await prepareReturningVisitor(page);
  await page.goto("/near?patch=soho", { waitUntil: "commit" });
  await expect(page.locator(".nmnCardTrust")).toHaveCount(0);

  const share = page.locator(".nmnSharePint button");
  await expect(share).toHaveCount(1);
  await expect(share).toHaveText("Share this pint");
  // Only the top card carries it.
  await expect(page.locator(".nmnList > li").first().locator(".nmnSharePint")).toHaveCount(1);

  await share.click();
  await expect(page.locator(".sharePintStatus")).toHaveText(
    "Link copied with the price.",
  );
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toMatch(
    /^£\d+\.\d{2} a pint at .+\. https?:\/\/[^ ]+\/pubs\/[^/?&]+\?card=pint$/,
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  const shareUrl = new URL(copied.slice(copied.lastIndexOf(" ") + 1));
  await page.goto(shareUrl.pathname + shareUrl.search);
  await expect(page.locator(".pubPage__price").first()).toContainText(copied.split(" ")[0]!);
  const id = shareUrl.pathname.split("/").at(-1)!;
  await expect(page.locator('[data-pub-action="map"]')).toHaveAttribute("href", new RegExp("[?&]sel=" + id + "$"));
  await expect(page.locator('meta[property="og:image"]').first()).toHaveAttribute("content", new RegExp("/api/pint-card[?]v=2&venue=" + id + "$"));
});

test("a pint share link previews that pub's own card", async ({ page, request }) => {
  await prepareReturningVisitor(page);
  await page.goto("/near?patch=soho", { waitUntil: "commit" });
  await expect(page.locator(".nmnCard")).toHaveCount(5);
  await page.locator(".nmnCard").first().click();
  await expect(page).toHaveURL(/\/map(\/[a-z-]+)?\?[^#]*\bsel=/);
  const venueId = new URL(page.url()).searchParams.get("sel");
  expect(venueId).toBeTruthy();

  const documentResponse = await request.get(
    `/map?sel=${encodeURIComponent(venueId!)}&card=pint`,
  );
  expect(documentResponse.status()).toBe(200);
  const html = await documentResponse.text();
  const ogImage = html.match(/<meta property="og:image" content="([^"]+)"/)?.[1] ?? "";
  expect(ogImage.replaceAll("&amp;", "&")).toContain(`/api/pint-card?v=3&venue=${encodeURIComponent(venueId!)}`);

  const image = new URL(ogImage.replaceAll("&amp;", "&"));
  const card = await request.get(image.pathname + image.search);
  expect(card.status()).toBe(200);
  expect(card.headers()["content-type"]).toBe("image/png");
});
