import { expect, test, type Locator, type Page, type Request } from "@playwright/test";
import { TONIGHT_SOURCE_EXPLANATION } from "./helpers/tonightSourceCopy";

import { installAuthDoubles, seedSignedIn } from "./helpers/authDoubles";

// Explicit Venue acceptance, the spine's single fetch and honest freshness.
// The grouping half of this surface is e2e/tonight-trusted-ui-grouping.spec.ts.

// Deterministic spine: a two-venue deal family (collapses to one card), plus a
// music and a quiz row — enough to show grouping, the secondary lanes, and an
// acceptable Venue, without depending on live upstream data.
// The venue ids are REAL ids out of public/data/venues_slim.json, not readable
// stand-ins: the Keep control renders only for a venue the map can open
// (tonightAcceptedVenueId over loadMapSelectableVenueIds), so a made-up id
// silently removes the very control these tests are about. The place names
// stay invented, because they come from the mocked row alone.
const TEST_TONIGHT_START = Date.now() + 60 * 60 * 1000;
// A row's own check must fall within the day for Tonight to show it
// (isTonightCheckedRow in lib/tonightOutListings.ts).
const TEST_ROW_OBSERVED_AT = new Date(Date.now() - 60_000).toISOString();
const ROWS = [
  { id: "d1", venueId: "venue-xjf3n0", placeName: "The Deal Arms A", kind: "deal", startsAt: new Date(TEST_TONIGHT_START).toISOString(), title: "Curry Club", source: { label: "Chain Co", url: "https://chain.example/deal" }, observedAt: TEST_ROW_OBSERVED_AT, confidence: "listed" },
  { id: "d2", venueId: "venue-1f5ygjb", placeName: "The Deal Arms B", kind: "deal", startsAt: new Date(TEST_TONIGHT_START).toISOString(), title: "Curry Club", source: { label: "Chain Co", url: "https://chain.example/deal" }, observedAt: TEST_ROW_OBSERVED_AT, confidence: "listed" },
  { id: "m1", venueId: "venue-3h52h", placeName: "The Blue Note", kind: "music", startsAt: new Date(TEST_TONIGHT_START + 60 * 60 * 1000).toISOString(), title: "Live Jazz", source: { label: "Listings", url: "https://listings.example/jazz" }, observedAt: TEST_ROW_OBSERVED_AT, confidence: "listed" },
  { id: "q1", venueId: "venue-lrz4u2", placeName: "The Sharp Wit", kind: "quiz", startsAt: new Date(TEST_TONIGHT_START - 30 * 60 * 1000).toISOString(), title: "Pub Quiz", source: { label: "Listings", url: "https://listings.example/quiz" }, observedAt: TEST_ROW_OBSERVED_AT, confidence: "listed" },
];

type WhatsOnBody = { sourceFreshnessKind?: string; sourceObservedAt?: string | null };

async function mockWhatsOn(page: Page, body: WhatsOnBody = {}, rows = ROWS) {
  await page.route("**/api/out?**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        status: "ready",
        events: [],
        openPlans: [],
        attribution: [],
        observedAt: {},
        providers: [],
      }),
    }),
  );
  await page.route("**/api/whats-on**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        rows,
        servedAt: new Date().toISOString(),
        sourceObservedAt: body.sourceObservedAt ?? "2026-07-20T12:00:00.000Z",
        sourceFreshnessKind: body.sourceFreshnessKind ?? "provider-observed",
        localityBasis: "london-default",
        asOf: body.sourceObservedAt ?? "2026-07-20T12:00:00.000Z",
      }),
    }),
  );
}

function trackWhatsOn(page: Page): string[] {
  const urls: string[] = [];
  page.on("request", (req: Request) => {
    if (req.url().includes("/api/whats-on")) urls.push(req.url());
  });
  return urls;
}

async function openTonight(page: Page, viewport = { width: 390, height: 844 }) {
  await page.setViewportSize(viewport);
  await page.addInitScript(() => window.localStorage.setItem("pubmax-tour-v1-done", "1"));
  const response = await page.goto("/tonight");
  expect(response?.status()).toBe(200);
  await expect(page.getByTestId("tonight-list")).toBeVisible();
}

// A Tonight row settles in with a scaled entrance (tonight.css `tonightRowIn`),
// so a rendered box measured while it runs is the row's animated box, not the
// laid-out one. The 48px touch target is a claim about the settled control, so
// let the row's animations finish before measuring anything inside it.
async function settleRowEntrance(target: Locator): Promise<void> {
  await target.evaluate(async (node) => {
    const row = node.closest(".tonightRow") ?? node;
    await Promise.all(
      row.getAnimations({ subtree: true }).map((animation) =>
        animation.finished.catch(() => undefined),
      ),
    );
  });
}

async function captureAnalytics(page: Page): Promise<unknown[]> {
  const payloads: unknown[] = [];
  await page.route("**/api/events", async (route) => {
    const raw = route.request().postData();
    if (raw) payloads.push(JSON.parse(raw));
    await route.fulfill({ status: 204, headers: { "cache-control": "no-store" } });
  });
  return payloads;
}

test.describe("Tonight trusted UI", () => {
  // Before each test's own init scripts, so a test's stored consent answer wins.
  test.beforeEach(async ({ page }) => {
    await installAuthDoubles(page);
    await seedSignedIn(page, "A");
  });

  test("keeps a Venue for tonight only after the explicit action", async ({ page }) => {
    await mockWhatsOn(page);
    await openTonight(page);

    expect(await page.evaluate(() => sessionStorage.getItem("pubmax:planning-intent:v1"))).toBeNull();
    const accept = page.getByRole("button", { name: "Keep The Deal Arms A for tonight" });
    const row = page.locator(".tonightRow", { has: accept });
    await row.getByRole("link").click();
    await expect(page).toHaveURL(/\/map\?[^#]*sel=venue-xjf3n0/);
    expect(new URL(page.url()).searchParams.get("accept")).toBeNull();
    expect(await page.evaluate(() => sessionStorage.getItem("pubmax:planning-intent:v1"))).toBeNull();

    await page.goBack();
    await expect(page.getByTestId("tonight-list")).toBeVisible();
    await expect(accept).toBeVisible();
    await settleRowEntrance(accept);
    const box = await accept.boundingBox();
    expect(box?.height).toBeGreaterThanOrEqual(48);
    const appearance = await accept.evaluate((button) => {
      const probe = document.createElement("span");
      probe.style.cssText = "position:fixed;background:var(--control-secondary-surface);border:1px solid var(--control-secondary-border);color:var(--ink)";
      document.body.appendChild(probe);
      const actual = getComputedStyle(button);
      const expected = getComputedStyle(probe);
      const result = {
        actual: [actual.backgroundColor, actual.borderColor, actual.color],
        expected: [expected.backgroundColor, expected.borderColor, expected.color],
      };
      probe.remove();
      return result;
    });
    expect(appearance.actual).toEqual(appearance.expected);
    await accept.click();
    await expect(page).toHaveURL(/\/map\?[^#]*accept=1[^#]*src=tonight/);
    const stored = await page.evaluate(() => {
      const raw = sessionStorage.getItem("pubmax:planning-intent:v1");
      return raw ? JSON.parse(raw) : null;
    });
    expect(stored?.source).toBe("tonight");
    expect(stored?.acceptedVenueId).toBe("venue-xjf3n0");
    expect(stored?.startsAt).toBeNull();
  });

  test("keeps a timed event's pub and London start in Plan", async ({ page }) => {
    const now = new Date();
    const startsAt = new Date(now.getTime() + 60 * 60_000);
    const londonStart = new Intl.DateTimeFormat("sv-SE", {
      timeZone: "Europe/London",
      dateStyle: "short",
      timeStyle: "short",
    }).format(startsAt).replace(" ", "T");
    await page.clock.setFixedTime(now);
    await mockWhatsOn(page, {}, [{
      id: "plan-event",
      venueId: "venue-xjf3n0",
      placeName: "Arnos Arms",
      kind: "music",
      startsAt: startsAt.toISOString(),
      title: "Live jazz",
      source: { label: "Pub listing", url: "https://example.com/jazz" },
      observedAt: TEST_ROW_OBSERVED_AT,
      confidence: "confirmed",
    }]);
    await openTonight(page);

    await page.getByRole("button", { name: "Keep Arnos Arms for tonight" }).click();
    await expect(page).toHaveURL(/\/map\?[^#]*accept=1[^#]*src=tonight/);
    await page.getByRole("button", { name: "Add to crawl: Arnos Arms" }).click();
    await expect(page).toHaveURL(/\/plan$/);
    await expect(page.locator(".planStop__name").first()).toHaveText("Arnos Arms");
    await expect(page.locator("#plan-time")).toHaveValue(londonStart);
  });

  test("storage denial stays on Tonight and emits no acceptance events", async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem("pubmaxx:analytics-consent:v1", "granted");
      const nativeSetItem = Storage.prototype.setItem;
      Storage.prototype.setItem = function setItem(key: string, value: string) {
        if (this === sessionStorage && key === "pubmax:planning-intent:v1") {
          throw new DOMException("Quota exceeded", "QuotaExceededError");
        }
        return nativeSetItem.call(this, key, value);
      };
    });
    const payloads = await captureAnalytics(page);
    await mockWhatsOn(page);
    await openTonight(page);

    await page.getByRole("button", { name: "Keep The Deal Arms A for tonight" }).click();

    await expect(page).toHaveURL(/\/tonight$/);
    await expect(page.locator(".tonightAcceptanceError")).toHaveText(
      "Couldn’t keep this pub on this device. Try again.",
    );
    // Visible error is action completion. Storage failed before trackEvent, so
    // no analytics request can be queued after this state.
    expect(payloads.some((payload) => (
      payload && typeof payload === "object"
      && ["venue_accepted", "planning_handoff_opened"].includes(
        String((payload as { name?: unknown }).name),
      )
    ))).toBe(false);
  });

  test("loads the spine once — secondary lanes reuse, never self-fetch", async ({ page }) => {
    const urls = trackWhatsOn(page);
    await mockWhatsOn(page);
    await openTonight(page);
    await expect(page.getByTestId("tonight-list")).toBeVisible();
    await page.waitForTimeout(500);
    // The main list fetches window=tonight; the lanes must NOT self-fetch by kind.
    expect(urls.filter((u) => /kind=deal|kind=music/.test(u))).toHaveLength(0);
    expect(urls.filter((u) => u.includes("window=tonight")).length).toBe(1);
  });

  test("renders honest unknown freshness, never request time", async ({ page }) => {
    await mockWhatsOn(page, { sourceFreshnessKind: "unknown", sourceObservedAt: null });
    await openTonight(page);
    await expect(page.locator("body")).not.toContainText(TONIGHT_SOURCE_EXPLANATION);
    await expect(page.getByText(/Checked 24 Jul/i)).toHaveCount(0);
  });
});

test.describe("Discover secondary lanes still self-fetch", () => {
  test("the deals lane fetches its own spine on /discover (no host to reuse)", async ({ page }) => {
    const urls = trackWhatsOn(page);
    await mockWhatsOn(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => window.localStorage.setItem("pubmax-tour-v1-done", "1"));
    // Discover needs a claimed account.
    await installAuthDoubles(page);
    await seedSignedIn(page, "A");
    const response = await page.goto("/discover");
    expect(response?.status()).toBe(200);
    // On Discover the lanes have no host rows, so they self-fetch by kind.
    await expect.poll(() => urls.some((u) => u.includes("kind=deal"))).toBe(true);
  });
});
