import { expect, test, type Page } from "@playwright/test";

import { installAuthDoubles, seedSignedIn } from "./helpers/authDoubles";
import { expectStreamedPageSettled } from "./helpers/streamedPage";

// THE SHELL AND THE WEB MUST DRAW ONE /tonight.
//
// The 13 September 2026 audit caught the iOS shell drawing /tonight with its
// way-onward doors ABOVE the listings while phone web drew them after
// (`actionsAfterContent`, components/ui/screen.tsx). On a clean install of
// main the shell drew the web's composition: the simulator binary under audit
// was a 5 September build whose synced config loaded a preview deployment
// from before #1575. So the root cause was a stale rig, not a shell defect,
// and this spec is the fence that keeps it that way. It drives the ways the
// shell opens Explore, then explicitly visits /tonight. The worker case checks
// an explicit Tonight visit with a stale shell copy in its cache. Both visits
// must match phone web drawing the same URL. Tonight needs a claimed account, and
// the raw document holds the account check until the browser answers, so the
// web order is read from the painted page, not from server HTML.

const VIEWPORT = { width: 390, height: 844 };
const PARITY_VERSION = "parity";

type Order = { actionsAfterLede: boolean; actionRows: number };

/**
 * The one /tonight on screen. Until the stream settles the document can hold a
 * second, hidden copy of the page, which doubles every row a read counts.
 */
async function expectOneTonight(page: Page): Promise<void> {
  await expect(page.getByTestId("tonight-lede").first()).toBeAttached({ timeout: 30_000 });
  await expectStreamedPageSettled(page);
}

/** Where the way-onward row sits against the lede, read out of the painted DOM. */
async function orderInDom(page: Page): Promise<Order> {
  await expectOneTonight(page);
  return page.evaluate(() => {
    const lede = document.querySelector('[data-testid="tonight-lede"]');
    const rows = document.querySelectorAll(".screenActions");
    const first = rows[0];
    return {
      actionsAfterLede: Boolean(
        lede && first && lede.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING,
      ),
      actionRows: rows.length,
    };
  });
}

/** The order phone web draws, read before the page boots as the shell. */
async function webOrder(page: Page): Promise<Order> {
  await page.setViewportSize(VIEWPORT);
  await page.goto("/tonight");
  return orderInDom(page);
}

/**
 * The Capacitor probe lib/nativePlatform.ts and public/theme-init.js read, past
 * first run. Installed on the CONTEXT, so a relaunch in a new page is the shell
 * too.
 */
async function bootAsShell(page: Page) {
  await page.setViewportSize(VIEWPORT);
  await page.context().addInitScript(() => {
    Object.defineProperty(window, "Capacitor", {
      configurable: true,
      value: { isNativePlatform: () => true, getPlatform: () => "ios" },
    });
    window.localStorage.setItem("pubmax:nativeFirstRun:routed:v1", "1");
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.localStorage.setItem("pubmax_onboarding_dismissed", "1");
  });
}

/** Put the audit's stale composition, doors first, into the worker's shell cache. */
async function plantStaleTonight(page: Page) {
  await page.evaluate(async (version) => {
    const cache = await caches.open(`pubmax-sw-shell-v2-${version}`);
    await cache.put(
      "/tonight",
      new Response(
        '<!doctype html><main data-testid="tonight-screen"><div class="screenActions">stale</div>' +
          '<div data-testid="tonight-lede"></div></main>',
        { headers: { "Content-Type": "text/html; charset=utf-8" } },
      ),
    );
  }, PARITY_VERSION);
}

test.describe.configure({ mode: "serial" });

test.beforeEach(async ({ page }) => {
  await installAuthDoubles(page);
  await seedSignedIn(page, "A");
});

test("a shell cold start opens Explore and an explicit Tonight visit matches the web", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const plain = await webOrder(page);
  // The way-onward row is in the head since the taste pass (18 Oct 2026):
  // the head is short enough that the first pub still clears the tab bar.
  // What this spec holds is that the shell and the web draw ONE order.
  expect(plain).toEqual({ actionsAfterLede: false, actionRows: 1 });

  await bootAsShell(page);
  await page.goto("/app-entry");
  await expect(page).toHaveURL(/\/map#explore$/);
  await page.goto("/tonight");
  await page.waitForURL(/\/tonight$/, { timeout: 30_000 });
  expect(await orderInDom(page)).toEqual(plain);
});

test("a worker-controlled shell never serves a stale /tonight while the network answers", async ({
  context,
  page,
}) => {
  test.setTimeout(120_000);
  const plain = await webOrder(page);

  await bootAsShell(page);
  await page.goto("/tonight");
  await orderInDom(page);
  const version = await page.evaluate(async (v) => {
    await navigator.serviceWorker.register(`/sw.js?v=${v}&cache-policy=plan-preview-safe-v2`);
    const ready = await navigator.serviceWorker.ready;
    return new URL(ready.active?.scriptURL ?? location.href).searchParams.get("v");
  }, PARITY_VERSION);
  expect(version).toBe(PARITY_VERSION);
  await plantStaleTonight(page);

  // A fresh launch of the same shell: a new page in the same context, so the
  // worker controls the navigation from its first request.
  const relaunch = await context.newPage();
  await installAuthDoubles(relaunch);
  await relaunch.setViewportSize(VIEWPORT);
  await relaunch.goto("/tonight");
  await relaunch.waitForURL(/\/tonight$/, { timeout: 30_000 });
  await expect
    .poll(() => relaunch.evaluate(() => Boolean(navigator.serviceWorker.controller)), {
      timeout: 15_000,
    })
    .toBe(true);
  expect(await orderInDom(relaunch)).toEqual(plain);
  await expect(relaunch.locator(".screenActions", { hasText: "stale" })).toHaveCount(0);

  // With the network gone the cached copy is the honest fallback, which is
  // what the offline ladder in public/sw.js promises. The online launch above
  // refreshed the shelf, so the stale copy is planted again first.
  await plantStaleTonight(relaunch);
  await context.setOffline(true);
  await relaunch.reload();
  await expect(relaunch.locator(".screenActions", { hasText: "stale" })).toHaveCount(1);
  await context.setOffline(false);
});
