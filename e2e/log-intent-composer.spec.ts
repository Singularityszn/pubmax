import { randomBytes } from "node:crypto";

import { expect, test, type Locator, type Page } from "./helpers/routeTeardown";

import { MAGIC_LINK_SENT_MESSAGE } from "@/lib/passwordlessAuth";

import { LANDING_MAP_NAME } from "./helpers/landingHero";
import { installDeterministicMapBasemap } from "./helpers/mapNetworkFixtures";
import { expectMapLoadingFrameReleased, mobileMapShellControl } from "./helpers/mobileMapShell";
import { expectHydrated } from "./helpers/streamedPage";

/**
 * GAP 18 (mobile store-readiness audit, 2026-09-04, 390x844).
 *
 * `/map?log=1` is the working entry to the core loop. The venue sheet opened
 * with the Pint Drop composer's price step starting at y=696 in an 844px
 * viewport and running 237px tall, so the price field sat on the bottom edge
 * and "Log it" was off screen behind the sheet's own action bar. The reader had
 * expressed exactly one intent and then had to scroll to act on it.
 *
 * What is asserted is the reveal and nothing more: the price step is IN the
 * viewport once the composer is up. The price field receives focus for typing.
 */
test.use({
  launchOptions: { args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] },
  viewport: { width: 390, height: 844 },
});

test("the log intent lands the reader on the composer's price step", async ({ page }) => {
  // The picker waits on the venue index and the composer on the sheet, and
  // both are load-bound on a fleet box: the second repeat of a two-repeat run
  // at load 50 spent 20s reaching the picker and ran out of the default 30s
  // test budget on the way to the composer. The waits below have to fit in
  // the test's own budget, so the test says it is slow.
  test.slow();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.localStorage.setItem("pubmaxx:analytics-consent:v1", "denied");
  });
  // The basemap is the house fixture, not the live tile host (#1489). The
  // nearby picker is a blurred sheet standing over the map for the whole of
  // the load, and under SwiftShader every one of the hundred-odd frames the
  // live tiles paint beneath it is composited in software through that blur:
  // measured on a production build, the picker arrived at 65 to 80 seconds
  // with live tiles and at 11 to 17 with this fixture, and with the blur
  // stripped it arrived at 11 either way. Nothing asserted here is about the
  // basemap, and the map's own tile specs keep the live host.
  await installDeterministicMapBasemap(page);

  const response = await page.goto("/map?log=1");
  expect(response?.status()).toBe(200);

  // With no `sel=`, the intent offers the nearby picker; take the pub it leads
  // with, which is the ordinary path from More map controls' "Log a price".
  // The picker needs the viewport's shards and the venue index before it can
  // name a pub, and that wait is load-bound: 11 to 17 seconds on a quiet box,
  // past 20 under a fleet build. The budget below is a wait for the index,
  // never a geometry ceiling; the reveal's own ceilings further down stay
  // exactly where GAP 18 put them.
  const nearby = page.locator(".logIntentNearbyBtn").first();
  await expect(nearby).toBeVisible({ timeout: 45_000 });
  // A control painted on the server is tappable before React attaches, so the
  // tap is retried rather than the assertion after it made harder. Only a tap
  // that was dropped is retried: a tap that landed closes the picker, and on a
  // loaded box the composer can take over 10s to follow it. Clicking the gone
  // button then waited out the whole budget on actionability and never looked
  // at the price step again, which read as a composer that never opened.
  const priceStep = page.getByTestId("spill-price-step");
  await expect(async () => {
    if (await nearby.isVisible()) await nearby.click({ timeout: 2_000 });
    await expect(priceStep).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 25_000 });

  await expect
    .poll(
      async () =>
        priceStep.evaluate((step) => Math.round(step.getBoundingClientRect().top)),
      { timeout: 15_000 },
    )
    .toBeLessThan(422);

  const placement = await priceStep.evaluate((step) => {
    const rect = step.getBoundingClientRect();
    return {
      top: Math.round(rect.top),
      bottom: Math.round(rect.bottom),
      viewportHeight: window.innerHeight,
    };
  });

  expect(placement.top, "the price step starts inside the viewport").toBeGreaterThanOrEqual(0);
  expect(
    placement.top,
    "the price step is not parked on the bottom edge, where it shipped",
  ).toBeLessThan(placement.viewportHeight / 2);

  // The price field itself is what the reader came to fill in.
  await expect(priceStep.locator("input").first()).toBeInViewport();

  await expect(page.locator("#venueTab-pints")).toHaveAttribute("aria-selected", "true");
  await expect(priceStep.getByLabel("What did it cost?")).toBeFocused();
});

const NEW_DRINKER_PRICE = "5.20";
const pricesTraces = new WeakMap<Page, () => Promise<Buffer>>();

async function finishPricesTrace(page: Page): Promise<void> {
  const stop = pricesTraces.get(page);
  if (!stop) return;
  pricesTraces.delete(page);
  await stop();
  await test.info().attach("Prices renderer", {
    path: test.info().outputPath("prices-renderer.json"),
    contentType: "application/json",
  });
}

test.afterEach(async ({ page }) => {
  await finishPricesTrace(page);
});

async function tracePricesInput(target: Locator): Promise<void> {
  const page = target.page();
  const browser = page.context().browser();
  if (!browser) throw new Error("Prices diagnostics require the owned browser.");
  await page.evaluate(() => {
    const report = (phase: string, event: string) => {
      const tab = document.getElementById("venueTab-pints");
      console.info("[prices-input] " + JSON.stringify({
        phase, event, at: Math.round(performance.now()),
        selected: tab?.getAttribute("aria-selected") === "true",
        focused: document.activeElement === tab,
      }));
    };
    for (const kind of ["pointermove", "pointerdown", "mousedown", "focusin", "pointerup", "mouseup", "click"]) {
      for (const capture of [true, false]) {
        window.addEventListener(kind, (event) => {
          if (!(event.target instanceof Element) || !event.target.closest("#venueTab-pints")) return;
          report(capture ? "capture" : "bubble", kind);
          if (kind === "click" && !capture) {
            queueMicrotask(() => report("microtask", kind));
            requestAnimationFrame(() => report("frame", kind));
          }
        }, { capture });
      }
    }
    report("armed", "click");
  });
  // This trace ends before email entry. Screenshots stay disabled.
  await browser.startTracing(page, {
    path: test.info().outputPath("prices-renderer.json"),
    categories: ["toplevel", "disabled-by-default-v8.cpu_profiler"],
  });
  pricesTraces.set(page, () => browser.stopTracing());
}

/**
 * The sign-in link local Supabase Auth emailed to this address, read from the
 * disposable project's mail catcher (Mailpit).
 */
async function emailedSignInLink(page: Page, address: string): Promise<string> {
  const mail = process.env.PW_DISPOSABLE_MAIL_URL;
  expect(mail, "the disposable runner names its mail catcher").toBeTruthy();
  let link = "";
  await expect(async () => {
    const search = await page.request.get(`${mail}/api/v1/search`, { params: { query: `to:"${address}"` } });
    expect(search.ok()).toBe(true);
    const { messages } = (await search.json()) as { messages: Array<{ ID: string }> };
    expect(messages, "one email reached the new address").toHaveLength(1);
    const message = await page.request.get(`${mail}/api/v1/message/${messages[0]!.ID}`);
    const { HTML, Text } = (await message.json()) as { HTML: string; Text: string };
    const body = `${Text}\n${HTML}`.replaceAll("&amp;", "&");
    link = /https?:\/\/[^\s"'<>]+\/auth\/v1\/verify\?[^\s"'<>]+/.exec(body)?.[0] ?? "";
    expect(link, "the email carries a verify link").not.toBe("");
  }).toPass({ timeout: 30_000 });
  return link;
}

/** Counts each deliberate tap a drinker makes, so the journey reports its length. */
function tapCounter() {
  const taps: string[] = [];
  async function tap(target: Locator, label: string): Promise<void> {
    await expectHydrated(target);
    if (label === "Prices") await tracePricesInput(target);
    await target.click();
    if (label === "Prices") {
      console.info("[prices-input] action-complete");
      await finishPricesTrace(target.page());
    }
    taps.push(label);
  }
  return {
    taps,
    tap,
    async selectTab(target: Locator, label: string) {
      await tap(target, label);
      await expect(target).toHaveAttribute("aria-selected", "true");
    },
    async tapUntil(target: Locator, label: string, landed: Locator) {
      let activated = false;
      await test.step(label, async () => {
        await expect(async () => {
          if (!activated && !(await landed.isVisible()) && await target.isVisible()) {
            await tap(target, label);
            activated = true;
          }
          await expect(landed).toBeVisible();
        }).toPass({ timeout: 45_000 });
      });
    },
  };
}

async function quietFirstRun(page: Page): Promise<void> {
  await traceRevealSync(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  // A production build sends sign-in to the live site. This journey never leaves the box.
  await page.context().route(/^https:\/\/([a-z0-9-]+\.)*pubmaxxing\.com\//, (route) => route.abort());
  await page.context().addInitScript(() => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.localStorage.setItem("pubmaxx:analytics-consent:v1", "denied");
  });
  await installDeterministicMapBasemap(page);
}

async function traceRevealSync(page: Page): Promise<void> {
  page.on("console", (message) => {
    if (/^\[(prices-input|reveal-sync)\] /.test(message.text())) console.info(message.text());
  });
  await page.addInitScript(() => {
    let previous: readonly unknown[] | undefined;
    let effects = 0;
    let results = 0;
    const report = (phase: string, count: number, flags: Record<string, boolean>) => {
      if (count <= 16 || (count & (count - 1)) === 0) {
        console.info("[reveal-sync] " + JSON.stringify({ phase, count, at: Math.round(performance.now()), ...flags }));
      }
    };
    Reflect.set(globalThis, "__pubmaxRevealSyncProbe", {
      deps(values: readonly unknown[]) {
        report("effect", ++effects, {
          sameMap: Object.is(previous?.[0], values[0]),
          sameLens: Object.is(previous?.[1], values[1]),
          sameLane: Object.is(previous?.[2], values[2]),
          sameSelection: Object.is(previous?.[3], values[3]),
        });
        previous = values;
      },
      result(current: unknown, next: unknown) {
        report("updater", ++results, { sameRequest: Object.is(current, next), hasRequest: current !== null });
        return next;
      },
    });
  });
  const baseURL = test.info().project.use.baseURL;
  if (!baseURL) throw new Error("Reveal diagnostics require the owned server origin.");
  const origin = new URL(baseURL).origin;
  const prefix = `"PubMap.useEffect": ()=>{
            if (!selectedId) return;
            const priceView = `;
  const updater = `setVenueRevealRequest({
                        "PubMap.useEffect": (current)=>{
                            if (!current || current.venueId !== selectedId) return current;
                            if (current.rows === priceView.rows && current.lane === priceView.lane) {
                                return current;
                            }
                            return {
                                ...current,
                                rows: priceView.rows,
                                lane: priceView.lane
                            };
                        }
                    }["PubMap.useEffect"]);`;
  await page.route((url) => url.origin === origin && /\/_next\/static\/chunks\/components_PubMap_tsx_[^/]+\.js$/.test(url.pathname), async (route) => {
    const response = await route.fetch({ maxRedirects: 0 });
    const body = await response.text();
    expect(body.split(prefix), "one verified reveal effect prefix").toHaveLength(2);
    expect(body.split(updater), "one verified reveal updater").toHaveLength(2);
    const observedUpdater = updater
      .replaceAll("return current;", "return globalThis.__pubmaxRevealSyncProbe.result(current, current);")
      .replace("return {", "return globalThis.__pubmaxRevealSyncProbe.result(current, {")
      .replace("};", "});");
    await route.fulfill({ response, body: body
      .replace(prefix, prefix.replace("const priceView = ", "globalThis.__pubmaxRevealSyncProbe.deps([communityPrices.byVenueId, experienceLens, mapDrinkLensCategory, selectedId]); const priceView = "))
      .replace(updater, observedUpdater) });
    console.info('[reveal-sync] {"phase":"applied","prefixMatches":1,"updaterMatches":1}');
  });
}

/** Which tab of the login page the new drinker uses: the default, or the one a stranger reads as theirs. */
type LoginDoor = "Sign in" | "New here";

async function newDrinkerLogsFirstPint(page: Page, door: LoginDoor): Promise<string[]> {
  const { taps, tap, selectTab, tapUntil } = tapCounter();
  const email = `new-drinker-${randomBytes(8).toString("hex")}@example.test`;
  const handle = `drinker_${randomBytes(5).toString("hex")}`;
  await quietFirstRun(page);

  await page.goto("/");
  await Promise.all([
    page.waitForURL((url) => url.pathname === "/map"),
    tap(page.locator(".lpHero").getByRole("link", { name: LANDING_MAP_NAME }), "Open the map"),
  ]);
  await expect(page).toHaveURL(/\/map$/);
  await expectMapLoadingFrameReleased(page);

  const more = await mobileMapShellControl(page, "more");
  const layers = page.locator('.mobileSheetPortal[data-sheet-kind="layers"]:visible');
  await tapUntil(more, "More map controls", layers);
  const logPrice = layers.getByRole("link", { name: "Log a price", exact: true });
  await selectTab(layers.getByRole("tab", { name: "Layers", exact: true }), "Layers");
  await expect(logPrice).toBeVisible();
  const picker = page.locator(".logIntentNearbyBtn").first();
  await tapUntil(logPrice, "Log a price", picker);
  await expect(page).toHaveURL(/\/map\?contribute=price$/);

  const venueSheet = page.locator('.mobileSheetPortal[data-sheet-kind="venue"]:visible:not([data-sheet-exiting="true"])');
  await tapUntil(
    picker,
    "pick the pub",
    venueSheet.getByRole("heading", { name: "Sign in to add a price", exact: true }),
  );
  const pintsPanel = venueSheet.locator("#venuePanel-pints");
  await selectTab(venueSheet.getByRole("tab", { name: "Prices", exact: true }), "Prices");
  await expect(pintsPanel).toBeVisible();
  const priceStep = page.getByTestId("spill-price-step");
  await tapUntil(
    pintsPanel.getByRole("button", { name: /^Log what you paid at / }),
    "Log what you paid",
    priceStep,
  );
  await expect(page, "the picked pub rides in the address").toHaveURL(/[?&]sel=/);
  const venueId = new URL(page.url()).searchParams.get("sel");

  const composer = page.getByRole("form", { name: "Pint Drop composer" });
  const venueName = (await composer.locator(".spillComposerIntro strong").textContent())?.trim();
  expect(venueName, "the composer names the pub").toBeTruthy();
  const price = priceStep.getByLabel("What did it cost?");
  await tap(price, "price field");
  await price.fill(NEW_DRINKER_PRICE);
  const pint = priceStep.getByRole("radio", { name: "Pint", exact: true });
  await tap(pint, "Pint");
  await expect(pint).toHaveAttribute("aria-checked", "true");

  await tapUntil(
    composer.getByRole("link", { name: "Sign in to post" }),
    "Sign in to post",
    page.getByRole("dialog", { name: "Sign in to keep your prices", exact: true }),
  );
  await tapUntil(
    page.getByRole("link", { name: "More ways to sign in", exact: true }),
    "More ways to sign in",
    page.getByRole("heading", { name: "Sign in or create your account", exact: true }),
  );
  await expect(page).toHaveURL(/\/login\?/);
  await expect(page.getByRole("button", { name: "Sign in with handle and password", exact: true })).toBeEnabled();
  if (door === "New here") {
    const tab = page.getByRole("tab", { name: "New here", exact: true });
    await selectTab(tab, "New here");
    await expect(page.getByRole("heading", { name: "Make an account" })).toBeVisible();
  }
  const emailForm = page.locator("form.authMagicLink");
  const emailField = emailForm.locator('input[type="email"]');
  await tap(emailField, "email field");
  await emailField.fill(email);
  await tap(emailForm.locator('button[type="submit"]'), "Email me a link");
  await expect(page.getByText(MAGIC_LINK_SENT_MESSAGE)).toBeVisible();

  // A phone mail app opens the link in a fresh tab: same browser storage, no
  // tab state from the page that asked for it. The account stays: it owns the
  // drop this journey proves, and the runner drops the whole database after.
  const link = await emailedSignInLink(page, email);
  const returned = await page.context().newPage();
  await installDeterministicMapBasemap(returned);
  await returned.goto(link);
  taps.push("open the emailed link");

  const onboarding = returned.getByRole("dialog", { name: "Let's get you in", exact: true });
  await expect(onboarding).toBeVisible({ timeout: 30_000 });
  const handleField = onboarding.getByRole("textbox", { name: "Your handle", exact: true });
  await tap(handleField, "handle field");
  await handleField.fill(handle);
  await expect(onboarding.getByText("Handle available.", { exact: true })).toBeVisible();
  const [claimed] = await Promise.all([
    returned.waitForResponse((response) => response.request().method() === "POST"
      && new URL(response.url()).pathname === "/api/identity/onboarding"),
    tap(onboarding.getByRole("button", { name: "Claim handle", exact: true }), "Claim handle"),
  ]);
  expect(claimed.ok(), "the new account claims its handle").toBe(true);
  await expect(onboarding).toBeHidden();
  await expect.poll(() => {
    const url = new URL(returned.url());
    return url.pathname === "/map" && url.searchParams.get("sel") === venueId && url.searchParams.get("log") === "1";
  }, { message: "the new account is back at the pub it was logging", timeout: 30_000 }).toBe(true);

  await expectMapLoadingFrameReleased(returned);
  const returnedComposer = returned.getByRole("form", { name: "Pint Drop composer" });
  await expect(returnedComposer.locator(".spillComposerIntro")).toContainText(venueName!);
  await expect(returnedComposer.getByLabel("What did it cost?")).toHaveValue(NEW_DRINKER_PRICE);
  await expect(returnedComposer.getByRole("radio", { name: "Pint", exact: true }))
    .toHaveAttribute("aria-checked", "true");
  await expect(returnedComposer.getByText(`@${handle}`)).toBeVisible();

  const dropPost = () => returned.waitForResponse((response) => response.request().method() === "POST"
    && new URL(response.url()).pathname === "/api/pint-drops");
  // A handle claimed without a date of birth logs its first price at once:
  // no age question stands between Log it and the saved drop.
  const [posted] = await Promise.all([
    dropPost(),
    tap(returnedComposer.getByRole("button", { name: "Log it" }), "Log it"),
  ]);
  expect(posted.status(), "Log it writes the drop with no age answer").toBe(201);
  await expect(returned.getByRole("button", { name: /18 or over/ })).toHaveCount(0);

  const feed = await returned.request.get("/api/pint-drops");
  expect(feed.ok()).toBe(true);
  const { drops } = (await feed.json()) as {
    drops: Array<{ venueId: string; handle: string; priceGbp: number | null; measure?: string }>;
  };
  expect(
    drops.filter((drop) => drop.venueId === venueId
      && drop.handle.replace(/^@+/, "") === handle
      && drop.priceGbp === Number(NEW_DRINKER_PRICE)
      && (drop.measure ?? "pint") === "pint"),
    "a signed-out reader sees the new drinker's public drop",
  ).toHaveLength(1);
  return taps;
}

test("a new phone account goes from Open the map to a public Pint Drop", async ({ page }, testInfo) => {
  test.skip(
    process.env.PW_DISPOSABLE_PLAN_AUTH !== "1",
    "A new account needs real local Supabase Auth. The keyless server cannot verify an account.",
  );
  test.slow();
  const taps = await newDrinkerLogsFirstPint(page, "Sign in");
  testInfo.annotations.push({ type: "taps", description: `${taps.length}: ${taps.join(" > ")}` });
  console.log(`new drinker taps (Sign in door): ${taps.length}: ${taps.join(" > ")}`);
});

test("a new phone account that picks New here still lands back on its Pint Drop", async ({ page }, testInfo) => {
  test.skip(
    process.env.PW_DISPOSABLE_PLAN_AUTH !== "1",
    "A new account needs real local Supabase Auth. The keyless server cannot verify an account.",
  );
  test.slow();
  const taps = await newDrinkerLogsFirstPint(page, "New here");
  testInfo.annotations.push({ type: "taps", description: `${taps.length}: ${taps.join(" > ")}` });
  console.log(`new drinker taps (New here door): ${taps.length}: ${taps.join(" > ")}`);
});
