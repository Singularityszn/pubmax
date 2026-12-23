import { expect, test, type Page } from "@playwright/test";
import { paintedPoints, readCamera, type PaintedPoint } from "./helpers/mapCameraProbe";
import { attachBill } from "./helpers/priceBill";
import { expectMapLoadingFrameReleased, openMobileMapLayers } from "./helpers/mobileMapShell";

// The UK base layer's two load-bearing promises, asserted in a real browser
// with a real MapLibre canvas (this spec runs in the `chromium-gl` project):
//
//   1. ARRIVAL. London's intentional street-level camera crosses
//      UK_BASE_MIN_ZOOM, so the base layer loads on normal Map entry. A camera
//      below the gate reads the count overview without fetching pub shards.
//   2. THE FLYWHEEL. Crossing the gate paints base pubs, and tapping one opens
//      the unverified sheet with the price-submission card on it - an unpriced
//      pub is where the first price is worth the most.
//
// `data-uk-base-count` and `data-uk-base-status` on .mapCanvasWrap are how the
// layer is observable from outside MapLibre; without both, a valid empty view,
// a failed read and a below-gate camera are the same screenshot.

const VIEWPORT = { width: 390, height: 844 };
const E2E_AUTH_USER_ID = "00000000-0000-4000-8000-000000000001";
const E2E_AUTH_STORAGE_KEY = "sb-pubmaxx-e2e-auth-token";

async function seedSignedInSession(page: Page): Promise<void> {
  await page.addInitScript(({ authStorageKey, userId }) => {
    window.localStorage.setItem(
      authStorageKey,
      JSON.stringify({
        access_token: "pubmaxx-e2e-access-token",
        refresh_token: "pubmaxx-e2e-refresh-token",
        expires_at: Math.floor(Date.now() / 1000) + 86_400,
        expires_in: 86_400,
        token_type: "bearer",
        user: {
          id: userId,
          aud: "authenticated",
          role: "authenticated",
          email: "price-e2e@example.test",
          app_metadata: {},
          user_metadata: {},
          created_at: "2026-07-29T00:00:00.000Z",
        },
      }),
    );
  }, {
    authStorageKey: E2E_AUTH_STORAGE_KEY,
    userId: E2E_AUTH_USER_ID,
  });
}

function ukBaseRequests(page: Page): string[] {
  const urls: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith("/data/uk_base/")) urls.push(path);
  });
  return urls;
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize(VIEWPORT);
  await page.addInitScript(() => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.localStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.localStorage.setItem("pubmax:map-first-visit-arrival:v1", "dismissed");
    window.localStorage.setItem("pubmaxx:analytics-consent:v1", "denied");
    window.localStorage.setItem("pubmax:e2e-defer-shell:v1", "now");
  });
});

test("normal London entry paints UK base pubs and takes a price", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await seedSignedInSession(page);
  await page.route("https://pubmaxx-e2e.supabase.co/**", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify({
        id: E2E_AUTH_USER_ID,
        aud: "authenticated",
        role: "authenticated",
        email: "price-e2e@example.test",
      }),
    });
  });
  await page.route("**/api/identity/onboarding", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ complete: true }),
    });
  });
  await page.route("**/api/identity/handle/current", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ handle: "night_owl" }),
    });
  });
  await page.route("**/api/price-submit**", async (route) => {
    if (route.request().method() !== "POST") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ prices: [], signals: [] }),
      });
      return;
    }
    await route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify({
        price: {
          id: "price-e2e-uk-base",
          venueId: "venue-uk-e2e",
          drinkCategory: "whisky",
          priceGbp: 4.2,
          submittedAt: new Date().toISOString(),
          source: "community",
          corroborations: 1,
        },
        attribution: { status: "credited", handle: "night_owl" },
      }),
    });
  });
  const requests = ukBaseRequests(page);

  const response = await page.goto("/map");
  expect(response?.status()).toBe(200);
  const wrap = page.locator(".mapCanvasWrap");
  await expect(wrap).toBeVisible({ timeout: 20_000 });
  await expect(wrap).toHaveAttribute("data-uk-base-status", "ready", {
    timeout: 30_000,
  });
  await expect
    .poll(async () => Number(await wrap.getAttribute("data-uk-base-count")), { timeout: 30_000 })
    .toBeGreaterThan(0);

  // The manifest is fetched once, and only cells the arrival viewport covers follow it.
  expect(requests.filter((url) => url.endsWith("manifest.json"))).toHaveLength(1);
  expect(requests.length).toBeGreaterThan(1);
  expect(requests.length).toBeLessThanOrEqual(8);

  // (2) A base pin opens the unverified sheet, and moving the selection STRAIGHT
  // from one base pub to another hands the second one a clean form. A price
  // typed for pub A that survives into pub B's form is a wrong price one tap
  // from being submitted, so the transition is driven here through a single
  // mounted sheet - pub A, type, tap pub B, with no close in between - rather
  // than asserted on a React key that would pass either way.
  //
  // Pin positions are data-dependent; paintedMapTapPoints names each UK base
  // mark the map is drawing (components/map/canvas/paintedPinProbe.ts).
  const sheet = page.locator(".unverifiedPub");
  const priceField = sheet.locator("input.vpsubInput");
  const TYPED_PRICE = "9.90";
  const name = sheet.locator(".unverifiedPubName");
  const title = page.locator('.mobileSheetPortal[data-sheet-kind="venue"] .mobileSharedSheetHeader h2');

  async function displayedName() {
    await expect(name).toHaveText(/\S/);
    const pub = (await name.innerText()).trim();
    await expect(title).toBeVisible();
    await expect(title).toHaveText(pub);
    return pub;
  }

  async function tapBasePin(exclude?: string) {
    let pins: PaintedPoint[] = [];
    await expect.poll(async () => {
      const camera = await readCamera(page);
      if (camera.moving || camera.settling) return 0;
      const unique = new Map<string, PaintedPoint>();
      for (const mark of await paintedPoints(page)) {
        if (mark.kind === "pin" && mark.id.startsWith("venue-uk-") && mark.id !== exclude) {
          unique.set(mark.id, mark);
        }
      }
      pins = [...unique.values()].sort((a, b) => a.y - b.y || a.x - b.x);
      return pins.length;
    }, { timeout: 60_000 }).toBeGreaterThan(exclude ? 0 : 1);

    // Re-reading the canvas here can return a different frame with no pins.
    const [pin] = pins;
    if (!pin) throw new Error("No UK base pin to tap");
    await page.mouse.click(pin.x, pin.y);
    if (!exclude) await page.locator(".explorePinOpen").click();
    await expect(page).toHaveURL((url) => url.searchParams.get("sel") === pin.id);
    await expect(sheet).toBeVisible();
    return pin.id;
  }

  const firstPinId = await tapBasePin();
  const firstName = await displayedName();
  await priceField.fill(TYPED_PRICE);
  await expect(priceField).toHaveValue(TYPED_PRICE);
  await priceField.blur();

  const secondPinId = await tapBasePin(firstPinId);
  await expect(name).not.toHaveText(firstName);
  const secondName = await displayedName();

  // Pub B inherits no draft price, receipt or error. Its own sourced price may still appear.
  await expect(priceField).toHaveValue("");
  await expect(sheet.locator(".vpsubStamp")).toHaveCount(0);
  await expect(sheet.locator(".vpsubError")).toHaveCount(0);
  // ODbL attribution travels with the pins wherever they are displayed.
  await expect(sheet).toContainText("OpenStreetMap contributors");

  // A base-pub selection must not open the curated venue inspector.
  await expect(page.locator(".venueInspector")).toHaveCount(0);

  // The flywheel: an unpriced pub takes a community price like any other.
  const logButton = sheet.getByRole("button", { name: "Log it" });
  await sheet.locator("input.vpsubInput").fill("4.20");
  await attachBill(sheet);
  await expect(logButton).toBeEnabled({ timeout: 20_000 });
  await expect(async () => {
    await logButton.click();
    await expect(sheet.locator(".vpsubStamp")).toContainText("£4.20", { timeout: 5_000 });
  }).toPass({ timeout: 60_000 });

  // (3) RESTORE. The tap wrote ?sel= plus its `at=` location hint; reloading
  // that URL must stream the pub's cell, fly the camera and reopen the SAME
  // unverified sheet - a shared base-pub link behaves like a curated one.
  await expect(page).toHaveURL((url) => url.searchParams.get("sel") === secondPinId);
  expect(page.url()).toContain("at=");
  await page.goto(page.url());
  const restoredSheet = page.locator(".unverifiedPub");
  await expect(restoredSheet).toBeVisible({ timeout: 45_000 });
  await expect(restoredSheet.locator(".unverifiedPubName")).toHaveText(secondName);
  expect(await displayedName()).toBe(secondName);
});

// The desktop drawer names a base pub's sheet for its own OSM kind. It used to
// read the curated selection, which a base pub never has, so a search that
// opened the base twin of a curated pub landed in a sheet called "Venue detail".
for (const pub of [
  { id: "venue-uk-n352930271", at: "51.5003,-0.0842", name: "The Leather Exchange", label: "Pub detail" },
  { id: "venue-uk-n4470162948", at: "51.5002,-0.0765", name: "The Doodle Bar", label: "Bar detail" },
]) {
  test(`a base pub's desktop sheet is named ${pub.label}`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/map?sel=${pub.id}&at=${pub.at}`);
    const sheet = page.getByRole("dialog", { name: pub.label, exact: true });
    await expect(sheet.locator(".unverifiedPubName")).toHaveText(pub.name, { timeout: 45_000 });
  });
}

test("a fresh national overview loads the overview without pub shards and lists priced areas on the phone", async ({
  page,
}) => {
  const requests = ukBaseRequests(page);
  const overviewRead = page.waitForResponse((response) =>
    new URL(response.url()).pathname === "/data/uk_base/overview.json" && response.ok(),
  );

  const response = await page.goto("/map?uk=1");
  expect(response?.status()).toBe(200);
  const wrap = page.locator(".mapCanvasWrap");
  await expect(wrap).toHaveAttribute("data-uk-base-status", "zoom_required", {
    timeout: 30_000,
  });
  await expect(wrap).toHaveAttribute("data-uk-base-count", "0");

  await overviewRead;
  await expectMapLoadingFrameReleased(page);
  const layers = await openMobileMapLayers(page);
  await layers.getByRole("button", { name: "List view of venues on the map" }).click();
  const list = page.locator('.mobileSheetPortal[data-sheet-kind="venue-list"]');
  await expect(list.getByRole("status").filter({ hasText: /areas in view/ })).toBeVisible();
  await expect(list.getByRole("list", { name: "Areas with listed pints" }).getByRole("button").first()).toContainText(/from £\d+\.\d{2}/);
  await list.getByRole("button", { name: "Close and return to the UK map", exact: true }).click();
  await expect(list).toHaveCount(0);

  // The bubbles and the search gazetteer are available below the zoom gate.
  // The pub manifest and cell shards must stay unfetched.
  expect(requests.filter((url) => url.endsWith("places.json"))).toHaveLength(1);
  expect(requests.filter((url) => url.endsWith("overview.json"))).toHaveLength(1);
  expect(
    requests.filter(
      (url) => !url.endsWith("places.json") && !url.endsWith("overview.json"),
    ),
  ).toEqual([]);
});
