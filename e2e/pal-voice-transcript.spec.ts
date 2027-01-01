import type { Page, WebSocketRoute } from "@playwright/test";
import { readFile } from "node:fs/promises";

import { projectOnMap } from "./helpers/mapCameraProbe";
import { expect, test } from "./helpers/ownClientIp";
import { answerTool, eventId, hear, nextEventId, requestTool, say, toneChunk } from "./helpers/palVoiceSocket";
import { askForFourPubs, openPalForVoiceTest, startCallFromMapChip } from "./helpers/palVoice";
import { installDeterministicMapBasemap } from "./helpers/mapNetworkFixtures";
import { expectMapLoadingFrameReleased } from "./helpers/mobileMapShell";
import { storeThemeChoice } from "./helpers/themeClock";

// The voice panel on /pal, driven through the REAL ElevenLabs SDK against a
// stand-in for the provider's socket. The stand-in speaks the provider's own
// event shapes (initiation, audio, agent_response, tentative and final user
// transcripts), so the panel is proved on what it will receive, without a key
// or a paid minute. Evidence lands in artifacts/pal-voice-transcript/ (gitignored).

const SHOTS = process.env.PAL_VOICE_EVIDENCE_DIR ?? "artifacts/pal-voice-transcript";
const SIGNED_URL = "wss://api.elevenlabs.io/v1/convai/conversation?agent_id=agent_e2e&conversation_signature=e2e";

test.use({
  channel: process.env.UI_UX_BROWSER_CHANNEL ?? "chromium",
  serviceWorkers: "block",
  permissions: ["microphone"],
  launchOptions: {
    args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"],
  },
});

/** Every event the real SDK sent on a socket, from its first message. */
const clientEvents = new WeakMap<WebSocketRoute, { type?: string; text?: string }[]>();

/** Sign in as A with a Pal and stub the provider socket. mapOnly never opens /pal. */
async function preparePalAccount(page: Page, memoryProposals = false, firstMessage?: string, hidden = false, mapOnly = false, context?: string): Promise<{ opened: Promise<WebSocketRoute> }> {
  await page.route("**/api/pub-pal/voice-token", (route) => {
    if (route.request().method() === "GET") {
      return route.fulfill({ json: { available: true, retention: "provider_default" } });
    }
    const body = route.request().postDataJSON() as { action?: string } | null;
    if (body?.action === "release") return route.fulfill({ status: 204 });
    return route.fulfill({ json: { signedUrl: SIGNED_URL, conversationId: "conv_e2e_transcript", maxSessionSeconds: 180, context: context ?? null, ...(firstMessage ? { overrides: { firstMessage, voiceId: null } } : {}) } });
  });

  let resolveSocket!: (socket: WebSocketRoute) => void;
  const opened = new Promise<WebSocketRoute>((resolve) => { resolveSocket = resolve; });
  await page.routeWebSocket(/api\.elevenlabs\.io/, (socket) => {
    const sent: { type?: string; text?: string }[] = [];
    clientEvents.set(socket, sent);
    socket.onMessage((message) => {
      const event = JSON.parse(String(message)) as { type?: string; text?: string };
      sent.push(event);
      if (event.type !== "conversation_initiation_client_data") return;
      if (firstMessage) {
        expect(event).toMatchObject({ conversation_config_override: { agent: { first_message: firstMessage } } });
      }
      socket.send(JSON.stringify({
        type: "conversation_initiation_metadata",
        conversation_initiation_metadata_event: {
          conversation_id: "conv_e2e_transcript",
          agent_output_audio_format: "pcm_16000",
          user_input_audio_format: "pcm_16000",
        },
      }));
      if (firstMessage) say(socket, firstMessage);
      resolveSocket(socket);
    });
  });

  await openPalForVoiceTest(page, { memoryProposals, hidden, mapOnly });
  // Wrapped, so awaiting the account does not also wait for the socket.
  return { opened };
}

async function openLiveVoice(page: Page, memoryProposals = false, firstMessage?: string, hidden = false, context?: string): Promise<WebSocketRoute> {
  const { opened } = await preparePalAccount(page, memoryProposals, firstMessage, hidden, false, context);
  const start = page.getByRole("button", { name: "Start voice chat", exact: true });
  await expect(start).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(".palVoiceEmpty")).toContainText("Cheap pints near Soho");
  // Only a dropped tap is tapped again. A taken tap swaps Start for End, and
  // a session that is slow to say it is listening must not be re-tapped
  // through a button that is gone (e2e/price-intent-lifecycle.spec.ts).
  await expect(async () => {
    if (await start.isVisible()) await start.click({ timeout: 2_000 });
    await expect(page.getByRole("status").filter({ hasText: /Pal is (listening|talking)/ })).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  return opened;
}

for (const width of [390, 1440]) {
  const mapAsk = width === 390 ? "spoken" : "typed";
  test(`${width}px: real SDK tool events show four mapped pubs, confirm memory, and open /map from a ${mapAsk} ask`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 });
    await installDeterministicMapBasemap(page, { londonFeature: true });
    const socket = await openLiveVoice(page, true);
    const query = "Find me four pubs in Soho and show them on the map.";
    hear(socket, query);
    const answer = await askForFourPubs(page, query);
    const deliver = (tool: string, result: unknown) => answerTool(socket, requestTool(socket, tool, `${tool}-${eventId}`), result);
    deliver("venue_prices", { ok: true, tool: "search_venues", answerHint: answer.answer, cards: answer.cards });
    await expect(page.getByRole("list", { name: "Pubs from the voice answer" }).locator("li")).toHaveCount(4);
    const map = page.getByRole("region", { name: "4 pubs on the map" });
    await map.scrollIntoViewIfNeeded();
    await expect(map.locator('[data-map-ready="true"]')).toBeVisible({ timeout: 20_000 });
    await expect(page).toHaveURL(/\/pal$/);

    deliver("venue_drinks", { ok: true, tool: "venue_drinks", answerHint: "Two recorded drinks.", cards: [
      { ...answer.cards[0], key: "wine", title: "Red wine at Shakespeares Head", price: 7.5, note: "Seen 2 October 2026. Corroboration pending.", provenance: { kind: "community-price", label: "People-logged" } },
      { ...answer.cards[0], key: "meal", title: "Lunch at Shakespeares Head", price: 18, note: "Published menu. Read 2 October 2026. Availability unknown.", provenance: { kind: "published-menu", label: "Pub menu" }, menuEvidence: { kind: "published-menu", itemId: "lunch", itemName: "Lunch", menu: "food", category: "meal", currency: "GBP", serving: "portion", caloriesKcal: null, caloriesProvenance: null, dietary: [], dietaryProvenance: null, observedAt: "2026-10-02", source: "Pub menu", sourceUrl: null, licence: "Published menu", availability: "unknown" } },
    ] });
    const sourced = page.getByRole("list", { name: "Pubs from the voice answer" });
    await expect(sourced.locator("li")).toHaveCount(6);
    // One read of the finished list: each separate read waits for the 3D Pal's next frame.
    const rows = await sourced.locator("li").evaluateAll((items) => items.map((item) => ({
      links: [...item.querySelectorAll("a")].map((link) => link.getAttribute("aria-label") ?? link.textContent?.trim()),
      text: item.textContent?.replace(/\s+/g, " "),
      badges: [...item.querySelectorAll(".priceBadge")].map((badge) => ({ text: badge.textContent?.trim(), titled: badge.hasAttribute("title") })),
    })));
    const rowFor = (title: string) => {
      const matching = rows.filter((row) => row.links.includes(title));
      expect(matching, title).toHaveLength(1);
      return matching[0]!;
    };
    for (const card of answer.cards) {
      const recommendation = rowFor(card.title);
      expect(recommendation.text).toContain(card.note);
      expect(recommendation.badges).toEqual(typeof card.price === "number" ? [{ text: `£${card.price.toFixed(2)}`, titled: true }] : []);
    }
    const wine = rowFor("Red wine at Shakespeares Head");
    const meal = rowFor("Lunch at Shakespeares Head");
    expect(wine.text).toContain("£7.50");
    expect(wine.text).toContain("Seen 2 October 2026. Corroboration pending.");
    expect(meal.text).toContain("£18.00");
    expect(meal.text).toContain("Published menu. Read 2 October 2026. Availability unknown.");
    expect([...wine.badges, ...meal.badges].filter((badge) => badge.titled)).toEqual([]);
    await expect(map).toBeVisible();
    await expect(map.locator(".palChatMapPin")).toHaveCount(4);

    let writes = 0;
    const memories: Array<Record<string, unknown>> = [];
    await page.route("**/api/pub-pal/memories", async (route) => {
      if (route.request().method() === "POST") {
        writes += 1;
        const memory = { id: "voice-memory-1", ...route.request().postDataJSON(), provenance: "user_confirmed", createdAt: "2026-10-20T00:00:00Z", updatedAt: "2026-10-20T00:00:00Z" };
        memories.push(memory);
        return route.fulfill({ status: 201, json: { memory } });
      }
      return route.fulfill({ json: { memories } });
    });
    hear(socket, "I prefer cask ale.");
    deliver("propose_memory", { ok: true, tool: "propose_memory", answerHint: "A card is waiting. Nothing is saved.", proposals: [{ id: "voice-test-memory-1", kind: "remember_memory", memoryKind: "drink_preference", value: "Cask ale", label: "Remember: Cask ale" }] });
    const confirm = page.getByRole("button", { name: "Remember: Cask ale", exact: true });
    await expect(confirm).toBeVisible();
    expect(writes).toBe(0);
    await confirm.click();
    await expect(page.getByRole("status").filter({ hasText: "Saved: Cask ale" })).toBeVisible();
    expect(writes).toBe(1);
    await expect(page.locator(".palMemoryList")).toContainText("Cask ale");
    await expect(map).toBeVisible();
    if (mapAsk === "spoken") {
      hear(socket, "Show me the map");
    } else {
      await page.locator(".palVoice input").fill("Show me the map");
      await page.getByRole("button", { name: "Send message", exact: true }).click();
    }
    await expect(page).toHaveURL(/\/map(?:\?|$)/);
    const bar = page.getByRole("region", { name: "Voice chat with Ripley" });
    await expect(bar).toBeVisible();
    say(socket, "Your recommended pubs are on the map.");
    await expect(bar).toContainText("Your recommended pubs are on the map.");
    await page.goto("/pal");
    await expect(page.locator(".palMemoryList")).toContainText("Cask ale");
  });
}

for (const [width, theme] of [[390, "light"], [1440, "dark"]] as const) {
  test(`${width}px ${theme}: "show me the map" opens /map and the same voice call carries on there`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    await storeThemeChoice(page, theme);
    await page.emulateMedia({ colorScheme: theme });
    await installDeterministicMapBasemap(page);
    let releases = 0;
    page.on("request", (request) => {
      if (new URL(request.url()).pathname === "/api/pub-pal/voice-token" && request.postDataJSON()?.action === "release") releases += 1;
    });
    const socket = await openLiveVoice(page);
    let socketClosed = false;
    socket.onClose(() => { socketClosed = true; });

    // On a phone the panel carries its own live head; on a desktop the big
    // portrait stays in view beside the panel, so the small one is hidden.
    // A head draws in one of two live modes (components/pal/usePalHead3D.ts):
    // "mesh" where the browser draws the 3D model, "live" where the posed
    // photograph stands in for it. Either is a head that moves.
    const LIVE_HEAD = /^(?:live|mesh)$/;
    const face = page.locator(".palVoiceFace");
    if (width <= 900) {
      await expect(face).toBeVisible();
      await expect(face).toHaveAttribute("data-head-3d", LIVE_HEAD);
    } else {
      await expect(face).toBeHidden();
    }

    // The portrait is a 3D head that lifts and nods on the Pal's own voice.
    // Off screen its loop sleeps, so the head is brought into view first.
    // The hook poses the portrait's own frame (components/pal/PalPortrait.tsx),
    // not the hero cell around it, so the frame is what is read.
    const head = page.locator(".palHomePortrait .palPortrait");
    await head.scrollIntoViewIfNeeded();
    await expect(head).toHaveAttribute("data-head-3d", LIVE_HEAD);
    // The reply lasts 1.5 seconds, which a slow runner can spend on one read.
    // The page records the lift and the mode, so neither can pass unseen.
    const panel = page.locator(".palVoice");
    const spoken = await panel.evaluateHandle((element, portrait) => {
      const seen = { lift: 0, modes: [] as string[] };
      const observer = new MutationObserver(() => {
        seen.lift = Math.max(seen.lift, Number.parseFloat(getComputedStyle(portrait!).getPropertyValue("--pal-lift")) || 0);
        seen.modes.push(element.getAttribute("data-mode") ?? "");
      });
      observer.observe(element, { attributes: true, attributeFilter: ["data-mode"] });
      observer.observe(portrait!, { attributes: true, attributeFilter: ["style"] });
      return seen;
    }, await head.elementHandle());
    say(socket, "Evening. I'm Ripley. Tell me the night you want and I'll find it.");
    await expect.poll(() => spoken.evaluate((seen) => seen.lift), { timeout: 5_000 }).toBeGreaterThan(0.5);
    const log = page.getByRole("log", { name: "Voice chat transcript" });
    await expect(log.locator(".palVoiceLine--pal")).toContainText("Tell me the night you want");
    await expect.poll(() => spoken.evaluate((seen) => seen.modes)).toContain("speaking");

    await expect(panel).toHaveAttribute("data-mode", "listening", { timeout: 10_000 });
    hear(socket, "cheap pints near", true);
    await expect(log.locator(".palVoiceLine--live")).toContainText("cheap pints near");

    hear(socket, "Cheap pints near Soho for four of us");
    // The fake microphone plays a steady tone, so the live "hearing you" row
    // can sit under the final line; the final line is what is asserted.
    await expect(log.locator(".palVoiceLine--you:not(.palVoiceLine--live)").last()).toHaveText("YouCheap pints near Soho for four of us");
    say(socket, "The Toucan on Carlisle Street has a pint price at £5.20. Want me to plan a route from there?");
    await expect(log.locator(".palVoiceLine--pal").last()).toContainText("The Toucan");

    hear(socket, "Show me the map");
    const mapCard = page.locator(".palVoiceMapCard");
    await expect(mapCard).toContainText("Opening the map");
    await expect(page).toHaveURL(/\/map(?:\?|$)/, { timeout: 15_000 });

    // The call lives in the shell, so the move to /map keeps the same socket.
    const bar = page.getByRole("region", { name: "Voice chat with Ripley" });
    await expect(bar).toBeVisible();
    say(socket, "Here's Soho on the map.");
    await expect(bar).toContainText("Here's Soho on the map.");
    await expect(bar.getByRole("status")).toHaveText(/Ripley is (listening|talking)/);
    expect(socketClosed).toBe(false);
    expect(releases).toBe(0);
    await expect(page.locator(".mapCanvasWrap")).toBeVisible();
    await expectMapLoadingFrameReleased(page);

    await bar.getByRole("button", { name: "End", exact: true }).click();
    await expect(bar).toBeHidden();
    await expect.poll(() => socketClosed).toBe(true);
    await expect.poll(() => releases).toBe(1);
  });
}

type PalPicksProbe = { sequence: number; scrim: boolean; speaking: number | null; picks: { number: number; venueId: string; x: number; y: number }[] };
type CameraReading = { center: [number, number]; zoom: number; moving: boolean; settling: boolean };

/** A live call on the main map at rest, with a grounded four-pub answer ready to deliver. */
async function openVoiceMap(page: Page, width: number) {
  await page.setViewportSize({ width, height: 844 });
  await installDeterministicMapBasemap(page);
  let socket: WebSocketRoute;
  if (width === 1440) {
    // The map's own chip starts the call in place. A phone has no chip, so its call starts on /pal.
    await releaseDeferredShell(page);
    const { opened } = await preparePalAccount(page, false, undefined, false, true);
    await page.goto("/map");
    await expectMapLoadingFrameReleased(page);
    await startCallFromMapChip(page);
    socket = await opened;
  } else {
    socket = await openLiveVoice(page);
    hear(socket, "Show me the map");
    await expect(page).toHaveURL(/\/map(?:\?|$)/, { timeout: 15_000 });
    await expectMapLoadingFrameReleased(page);
  }
  const answer = await askForFourPubs(page, "Find me four pubs in Soho and show them on the map.") as { answer: string; cards: { venueId: string; title: string; price: number; provenance: { label: string } }[] };
  const index = JSON.parse(await readFile("public/data/venues_slim.json", "utf8")) as { rows: { id: string; lat: number; lng: number }[] };
  const deliver = (cards: unknown[]) => {
    nextEventId();
    answerTool(socket, requestTool(socket, "search_venues", `search_venues-${eventId}`), { ok: true, tool: "search_venues", answerHint: answer.answer, cards,
      data: { venues: index.rows.filter((venue) => answer.cards.some((card) => card.venueId === venue.id)).map(({ id, lat, lng }) => ({ id, lat, lng })) },
    });
  };

  await expect.poll(() => page.evaluate(() => Boolean(
    (window as unknown as { __pubmaxMapCamera?: unknown }).__pubmaxMapCamera,
  ))).toBe(true);
  const camera = () => page.evaluate(() => (window as unknown as { __pubmaxMapCamera: { read: () => CameraReading } }).__pubmaxMapCamera.read());
  const picks = () => page.evaluate(() => (window as unknown as { __pubmaxPalPicks?: () => PalPicksProbe }).__pubmaxPalPicks?.() ?? null);
  const settled = (timeout = 10_000) => expect.poll(async () => { const reading = await camera(); return !reading.moving && !reading.settling; }, { timeout }).toBe(true);
  await settled(20_000);
  const drawPicks = async () => {
    deliver(answer.cards);
    await expect.poll(async () => (await picks())?.picks.map((pick) => pick.number), { timeout: 5_000 }).toEqual([1, 2, 3, 4]);
  };
  return { socket, answer, deliver, camera, picks, settled, drawPicks };
}

for (const width of [390, 1440]) {
  test(`${width}px: a grounded voice answer draws numbered picks on the main map and frames them`, async ({ page }) => {
    const { answer, camera, picks, settled, drawPicks } = await openVoiceMap(page, width);
    const before = await camera();

    await drawPicks();
    const painted = (await picks())!;
    expect(painted.scrim).toBe(true);
    expect(painted.picks.map((pick) => pick.venueId)).toEqual(answer.cards.map((card) => card.venueId));
    const latency = await page.evaluate(() => {
      const grounded = performance.getEntriesByName("pubmax:pal-picks-grounded").at(-1);
      const shown = performance.getEntriesByName("pubmax:pal-picks-painted").at(-1);
      return grounded && shown ? shown.startTime - grounded.startTime : null;
    });
    test.info().annotations.push({ type: "result-to-picks-ms", description: String(latency) });
    test.info().annotations.push({ type: "result-to-picks-target-ms", description: "300" });
    expect(latency).not.toBeNull();
    expect(latency!).toBeGreaterThanOrEqual(0);
    expect(latency!, "300 ms target, with the approved 600 ms timing ceiling").toBeLessThanOrEqual(600);

    // The `pal` intent frames the picks: the camera moves off the opening view
    // and every pick ends up inside the phone's viewport.
    await settled();
    const framed = await camera();
    expect(framed.zoom).toBeGreaterThan(before.zoom);
    for (const pick of (await picks())!.picks) {
      expect(pick.x).toBeGreaterThan(0);
      expect(pick.x).toBeLessThan(width);
      expect(pick.y).toBeGreaterThan(0);
      expect(pick.y).toBeLessThan(844);
    }
  });

  test(`${width}px: a tap on a pick opens its pub, and the call carries on`, async ({ page }) => {
    const { answer, picks, settled, drawPicks } = await openVoiceMap(page, width);
    await drawPicks();
    await settled();
    const [first] = (await picks())!.picks;
    await page.getByRole("button", { name: `1. ${answer.cards[0]!.title}`, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`sel=${encodeURIComponent(first!.venueId)}`));
    await expect(page.getByRole("region", { name: "Voice chat with Ripley" }).getByRole("status")).toHaveText(/Ripley is (listening|talking)/);
  });
}

test("a cold /map defers the voice transport chunk until the chip tap", async ({ page }) => {
  // The runtime WebSocket access identifies the transport chunk independently
  // of its filename or source. A cold download of that chunk fails this check.
  await releaseDeferredShell(page);
  await installDeterministicMapBasemap(page);
  const { opened } = await preparePalAccount(page, false, undefined, false, true);
  const scripts = new Set<string>();
  page.on("request", (request) => {
    if (request.resourceType() === "script") scripts.add(request.url());
  });
  await page.goto("/map");
  await expectMapLoadingFrameReleased(page);
  const chip = page.getByRole("button", { name: "Talk to Ripley, your Pub Pal", exact: true });
  await expect(chip).toBeVisible();
  const coldScripts = [...scripts];
  await chip.hover();
  await chip.focus();
  await page.mouse.down();
  await page.screenshot({ path: `${SHOTS}/cold-map-focused.png` });
  const beforeTap = [...scripts];
  await page.evaluate(() => {
    const surface = window as unknown as { voiceSocketStacks: string[] };
    surface.voiceSocketStacks = [];
    const transport = window.WebSocket;
    Object.defineProperty(window, "WebSocket", {
      configurable: true,
      get() {
        surface.voiceSocketStacks.push(new Error().stack ?? "");
        return transport;
      },
    });
  });
  await page.mouse.up();
  await opened;
  await expect(page.locator(".palVoiceBar").getByRole("status")).toHaveText(/Ripley is (listening|talking)/);
  const stacks = await page.evaluate(() => (window as unknown as { voiceSocketStacks: string[] }).voiceSocketStacks);
  await test.info().attach("voice-transport-stacks", {
    body: JSON.stringify(stacks, null, 2), contentType: "application/json",
  });
  const caller = stacks.flatMap((stack) => stack.split("\n").slice(2))
    .map((frame) => frame.match(/https?:\/\/[^\s)]+/)?.[0]?.replace(/:\d+:\d+$/, ""))
    .find(Boolean);
  expect(caller, "The live voice startup must identify its transport script").toBeTruthy();
  expect(coldScripts).not.toContain(caller);
  expect(beforeTap).not.toContain(caller);
  expect([...scripts]).toContain(caller);
  await test.info().attach("cold-map-network", {
    body: JSON.stringify({ coldScripts, beforeTap, transportCaller: caller, stacks }, null, 2), contentType: "application/json",
  });
  await page.getByRole("button", { name: "End", exact: true }).click();
  await expect(chip).toBeVisible();
});

test.describe("repeated voice search", () => {
  test.use({ hasTouch: true });
/** Repeated voice searches replace old recommendations and preserve independent detail. */
async function openRepeatedSearch(page: Page, detailFirst: boolean) {
  await page.setViewportSize({ width: 390, height: 1000 });
  await installDeterministicMapBasemap(page, { londonFeature: true });
  const socket = await openLiveVoice(page);
  hear(socket, "Find four pubs in Soho, then four near Bank.");
  const { cards: soho } = await askForFourPubs(page, "Find four pubs in Soho");
  const { cards: bank } = await askForFourPubs(page, "Find four pubs near Bank");
  expect(bank.map((card: { venueId: string }) => card.venueId)).not.toEqual(soho.map((card: { venueId: string }) => card.venueId));
  const request = (tool: string, id: string) => requestTool(socket, tool, id);
  const complete = (event: ReturnType<typeof request>, cards: unknown[], canonical = event.tool_name) =>
    answerTool(socket, event, { ok: true, tool: canonical, answerHint: "Recorded results.", cards });
  const first = request("search_venues", "first-search");
  complete(first, soho);
  const list = page.getByRole("list", { name: "Pubs from the voice answer" });
  await expect(list.locator("li")).toHaveCount(4);
  const menu = request("venue_drinks", "menu-old-pub");
  const detail = [{ ...soho[0], key: "menu-detail", title: "Menu at the earlier pub" }];
  if (detailFirst) complete(menu, detail);
  const lateOld = request("search_venues", "late-old-search");
  const latest = request("search_venues", "latest-search");
  complete(latest, bank);
  if (!detailFirst) complete(menu, detail);
  complete(lateOld, soho);
  complete(latest, bank);
  complete(request("city_status", "status"), [{ key: "status", title: "Tube status", note: "No severe delays." }]);
  await expect(list.locator("li")).toHaveCount(5);
  await expect(list.getByRole("link", { name: "Menu at the earlier pub", exact: true })).toHaveCount(1);
  for (const card of bank) await expect(list.getByRole("link", { name: card.title, exact: true })).toHaveCount(1);
  const map = page.getByRole("region", { name: "4 pubs on the map", exact: true });
  await map.scrollIntoViewIfNeeded();
  await expect(map.locator('[data-map-ready="true"]')).toBeVisible({ timeout: 20_000 });
  const pins = map.locator(".palChatMapPin");
  await expect(pins).toHaveCount(4);
  expect(await pins.evaluateAll(nodes => nodes.map(node => node.getAttribute("data-venue-id")))).toEqual(bank.map((card: { venueId: string }) => card.venueId));
  return { socket, soho, bank, request, complete, list, map, pins };
}
const venueIds = (nodes: Element[]) => nodes.map(node => node.getAttribute("data-venue-id"));
const idsOf = (cards: { venueId: string }[]) => cards.map((card) => card.venueId);
for (const detailFirst of [true, false]) {

  test(`the newest voice search wins over a late one, and a new call starts empty (${detailFirst})`, async ({ page }) => {
    const { soho, bank, request, complete, list, pins } = await openRepeatedSearch(page, detailFirst);
    complete(request("search_venues", "changed"), soho);
    await expect.poll(() => pins.evaluateAll(venueIds)).toEqual(idsOf(soho));
    complete(request("venue_prices", "alias-search"), bank, "search_venues");
    await expect.poll(() => pins.evaluateAll(venueIds)).toEqual(idsOf(bank));
    const oldAlias = request("venue_prices", "late-alias-search");
    const newestSearch = request("search_venues", "newest-search");
    complete(newestSearch, soho);
    complete(oldAlias, bank, "search_venues");
    await expect.poll(() => pins.evaluateAll(venueIds)).toEqual(idsOf(soho));
    await expect(list.locator("li")).toHaveCount(5);
    await page.getByRole("button", { name: "End", exact: true }).click();
    await expect(pins).toHaveCount(4);
    await page.getByRole("button", { name: "Start voice chat", exact: true }).click();
    await expect(list).toHaveCount(0);
  });
}

});

for (const action of ["mute", "delete", "leave", "sign out"] as const) {
  test(`voice boundary: ${action} stops the real SDK socket and microphone`, async ({ page }) => {
    await page.setViewportSize({ width: action === "sign out" ? 1440 : 390, height: 844 });
    await installDeterministicMapBasemap(page);
    await page.addInitScript(() => {
      const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      const tracks: MediaStreamTrack[] = [];
      Object.assign(window, { voiceTestTracks: tracks });
      navigator.mediaDevices.getUserMedia = async (constraints) => {
        const stream = await original(constraints);
        tracks.push(...stream.getTracks());
        return stream;
      };
    });
    let releases = 0;
    page.on("request", (request) => {
      if (new URL(request.url()).pathname === "/api/pub-pal/voice-token" && request.method() === "POST" && request.postDataJSON()?.action === "release") releases += 1;
    });
    const socket = await openLiveVoice(page);
    let closed = false;
    socket.onClose(() => { closed = true; });
    if (action === "mute") await page.getByRole("button", { name: "Voice allowed Tap to mute Pal everywhere", exact: true }).click();
    if (action === "delete") {
      page.once("dialog", dialog => dialog.accept());
      await page.getByRole("button", { name: "Delete Ripley Deletes your Pal and all its memories", exact: true }).click();
    }
    if (action === "leave") await page.getByRole("link", { name: "Choose pubs yourself", exact: true }).click();
    if (action === "sign out") {
      hear(socket, "Show me the map");
      await expect(page).toHaveURL(/\/map(?:\?|$)/);
      await page.getByRole("button", { name: /Account options/ }).first().click();
      await page.locator(".authAccountMenu").getByRole("button", { name: "Sign out", exact: true }).click();
    }
    await expect.poll(() => closed).toBe(true);
    await expect.poll(() => releases).toBe(1);
    await expect.poll(() => page.evaluate(() => {
      const tracks = (window as unknown as { voiceTestTracks: MediaStreamTrack[] }).voiceTestTracks;
      return tracks.length > 0 && tracks.every(track => track.readyState === "ended");
    })).toBe(true);
    await expect(page.locator(".palVoiceBar")).toHaveCount(0);
    await test.info().attach("voice-cleanup", { body: JSON.stringify({ action, closed, releases, tracks: await page.evaluate(() => (window as unknown as { voiceTestTracks: MediaStreamTrack[] }).voiceTestTracks.map(track => track.readyState)) }), contentType: "application/json" });
  });
}

// The acceptance oracle is step 6: playback selects the named pick, preserves
// its price receipt, repeats each occurrence, and stops on interruption.
type Step6 = readonly [width: number, theme: "light" | "dark", reducedMotion: "reduce" | "no-preference"];
const STEP6: readonly Step6[] = [[390, "light", "no-preference"], [768, "dark", "reduce"], [1440, "dark", "no-preference"]];
async function openStep6(page: Page, [width, theme, reducedMotion]: Step6) {
  await page.setViewportSize({ width, height: 1000 });
  await storeThemeChoice(page, theme);
  await page.emulateMedia({ reducedMotion });
  await installDeterministicMapBasemap(page);
  const socket = await openLiveVoice(page);
  const venues = [
    { id: "venue-1t8siin", lat: 51.5139, lng: -0.132474 },
    { id: "venue-1ozggok", lat: 51.51118, lng: -0.13631 },
  ];
  // Disposable provider receipts, never written to a server or shared store.
  const cards = ["The Crown & Two Chairmen", "The Crown"].map((title, index) => ({
    key: `step6-${index}`, venueId: venues[index]!.id, title, place: "Soho",
    note: "Disposable browser fixture", price: index === 0 ? 5.20 : 6.40,
    provenance: { kind: "directory", label: "Disposable menu fixture. Recorded 10 Nov 2026.", url: "https://example.test/menu" },
  }));
  const deliver = () => {
    const request = { tool_name: "search_venues", tool_call_id: `step6-${nextEventId()}`, tool_type: "webhook", event_id: eventId };
    socket.send(JSON.stringify({ type: "agent_tool_request", agent_tool_request: request }));
    socket.send(JSON.stringify({ type: "agent_tool_response_full_payload", agent_tool_response_full_payload: {
      ...request, is_error: false, is_called: true,
      full_tool_result: JSON.stringify({ requestedTool: "search_venues", result: {
        ok: true, tool: "search_venues", answerHint: "Two disposable test recommendations.", cards, data: { venues },
      } }),
    } }));
  };
  const startReply = (text: string) => {
    const id = nextEventId();
    socket.send(JSON.stringify({ type: "agent_response", agent_response_event: { agent_response: text, event_id: id } }));
    return id;
  };
  const audio = (id: number, text: string, stepMs = 10) => {
    const chars = [...text];
    socket.send(JSON.stringify({ type: "audio", audio_event: {
      audio_base_64: toneChunk(), event_id: id,
      alignment: { chars, char_start_times_ms: chars.map((_, i) => i * stepMs), char_durations_ms: chars.map(() => stepMs) },
    } }));
  };
  const marker = (number: number) => page.getByRole("button", { name: `${number}. ${cards[number - 1]!.title}`, exact: true });
  const focused = () => page.locator(".palPick[data-speaking]");
  const card = page.locator(".palVoiceBarPick");
  const toMap = async () => {
    hear(socket, "Show me the map");
    await expect(page).toHaveURL(/\/map(?:\?|$)/);
    deliver();
    await expectMapLoadingFrameReleased(page);
    await expect(marker(1)).toBeVisible();
    await expect(marker(2)).toBeVisible();
    await expect.poll(() => page.evaluate(() => {
      const map = (window as unknown as { __pubmaxMapCamera?: { read: () => CameraReading } }).__pubmaxMapCamera?.read();
      return map && !map.moving && !map.settling;
    })).toBe(true);
  };
  const interrupt = () => socket.send(JSON.stringify({ type: "interruption", interruption_event: { event_id: nextEventId() } }));
  return { cards, deliver, startReply, audio, marker, focused, card, toMap, interrupt };
}

for (const step6 of STEP6) {
  const [width, theme, reducedMotion] = step6;
  test(`step 6 playback boundaries at ${width}px with ${reducedMotion} motion`, async ({ page }, testInfo) => {
    const { cards, startReply, audio, marker, focused, card, toMap } = await openStep6(page, step6);
    await toMap();
    const camera = await page.evaluate(() => (window as unknown as { __pubmaxMapCamera: { read: () => CameraReading } }).__pubmaxMapCamera.read());

    // Receiving text alone cannot trigger the visual cue before audio plays.
    const id = startReply("The Crown and Two Chairmen. The Crown. The Crown and Two Chairmen.");
    await expect(page.locator(".palVoiceBarCaption")).toContainText("Two Chairmen");
    await expect(focused()).toHaveCount(0);
    audio(id, "The Crown and Two Chairmen. ");
    await expect(marker(1)).toHaveAttribute("data-speaking", "");
    await expect(marker(2)).not.toHaveAttribute("data-speaking", "");
    await expect(card).toContainText("The Crown & Two Chairmen");
    await expect(card).toContainText("£5.20");
    await expect(card).not.toContainText(cards[0]!.provenance.label);
    await expect(card.getByRole("link")).toHaveCount(0);
    const style = await marker(1).evaluate(button => ({ animation: getComputedStyle(button).animationName, ring: getComputedStyle(button).boxShadow }));
    expect(style.animation).toBe(reducedMotion === "reduce" ? "none" : "palPickPulse");
    expect(style.ring).not.toBe("none");

    // Every repeated occurrence in one reply must replace the previous card.
    audio(id, "The Crown. ");
    await expect(marker(2)).toHaveAttribute("data-speaking", "");
    await expect(card).toContainText("£6.40");
    audio(id, "The Crown and Two Chairmen. ");
    await expect(marker(1)).toHaveAttribute("data-speaking", "");
    await expect(card).toContainText("£5.20");
    if (reducedMotion === "no-preference") {
      await marker(1).evaluate(button => button.getAnimations().forEach(animation => animation.finish()));
      audio(id, "The Crown and Two Chairmen. ");
      await expect.poll(() => marker(1).evaluate(button => button.getAnimations().some(animation => animation.playState === "running"))).toBe(true);
    }
    const after = await page.evaluate(() => (window as unknown as { __pubmaxMapCamera: { read: () => CameraReading } }).__pubmaxMapCamera.read());
    expect(after.center).toEqual(camera.center);
    expect(after.zoom).toBe(camera.zoom);

    // A later chunk corrects a shorter reference at the same spoken position.
    const split = startReply("The Crown and Two Chairmen.");
    audio(split, "The Crown ");
    await expect(marker(2)).toHaveAttribute("data-speaking", "");
    audio(split, "and Two Chairmen.");
    await expect(marker(1)).toHaveAttribute("data-speaking", "");
    await expect(card).toContainText("The Crown & Two Chairmen");
    await testInfo.attach("step6-provider-and-rendered-state", { body: JSON.stringify({ browserVersion: page.context().browser()?.version(), width, theme, reducedMotion, cards, style, camera, after }), contentType: "application/json" });
  });
}

// Step 7: the agent's map client tools move only the view. A pick number the
// map does not show goes back to the agent as a contextual update.
for (const [width, theme] of [[390, "light"], [1440, "dark"]] as const) {
  test(`${width}px ${theme}: the agent's map tools fly to an area, focus, open and clear picks, and refuse a pick not on the map`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 844 });
    await storeThemeChoice(page, theme);
    await installDeterministicMapBasemap(page);
    const socket = await openLiveVoice(page);
    const sent: { type?: string; text?: string; tool_call_id?: string; result?: string; is_error?: boolean }[] = [];
    socket.onMessage((message) => { sent.push(JSON.parse(String(message))); });
    const venues = [
      { id: "venue-1t8siin", lat: 51.5139, lng: -0.132474 },
      { id: "venue-1ozggok", lat: 51.51118, lng: -0.13631 },
    ];
    // Disposable provider receipts, never written to a server or shared store.
    const cards = ["The Crown & Two Chairmen", "The Crown"].map((title, index) => ({
      key: `step7-${index}`, venueId: venues[index]!.id, title, place: "Soho",
      note: "Disposable browser fixture", price: index === 0 ? 5.20 : 6.40,
      provenance: { kind: "directory", label: "Disposable menu fixture. Recorded 10 Nov 2026.", url: "https://example.test/menu" },
    }));
    const request = { tool_name: "search_venues", tool_call_id: `step7-${nextEventId()}`, tool_type: "webhook", event_id: eventId };
    socket.send(JSON.stringify({ type: "agent_tool_request", agent_tool_request: request }));
    socket.send(JSON.stringify({ type: "agent_tool_response_full_payload", agent_tool_response_full_payload: {
      ...request, is_error: false, is_called: true,
      full_tool_result: JSON.stringify({ requestedTool: "search_venues", result: {
        ok: true, tool: "search_venues", answerHint: "Two disposable test recommendations.", cards, data: { venues },
      } }),
    } }));
    const call = (tool_name: string, parameters: Record<string, unknown>) => {
      const id = nextEventId();
      const tool_call_id = `${tool_name}-${id}`;
      socket.send(JSON.stringify({ type: "client_tool_call", client_tool_call: { tool_name, tool_call_id, parameters, event_id: id } }));
      return tool_call_id;
    };
    const answered = (id: string) => expect.poll(() => sent.find((event) => event.type === "client_tool_result" && event.tool_call_id === id)?.is_error).toBe(false);
    const camera = () => page.evaluate(() => (window as unknown as { __pubmaxMapCamera: { read: () => CameraReading } }).__pubmaxMapCamera.read());
    const settled = () => expect.poll(async () => {
      const reading = await page.evaluate(() => (window as unknown as { __pubmaxMapCamera?: { read: () => CameraReading } }).__pubmaxMapCamera?.read());
      return Boolean(reading && !reading.moving && !reading.settling);
    }, { timeout: 20_000 }).toBe(true);
    const picks = () => page.evaluate(() => (window as unknown as { __pubmaxPalPicks?: () => PalPicksProbe }).__pubmaxPalPicks?.() ?? null);

    // From /pal, "take me to Camden" opens the map framed on Camden, not on the picks.
    await answered(call("map_fly_to_area", { area: "Camden" }));
    await expect(page).toHaveURL(/\/map(?:\?|$)/, { timeout: 15_000 });
    await expectMapLoadingFrameReleased(page);
    await expect.poll(async () => (await picks())?.picks.length, { timeout: 10_000 }).toBe(2);
    await settled();
    // The pitched camera can put the centre coordinate north of the visible target.
    const camden = await camera();
    const canvas = (await page.locator(".maplibregl-canvas").boundingBox())!;
    const target = await projectOnMap(page, [-0.143, 51.539]);
    const middle = { x: canvas.x + canvas.width / 2, y: canvas.y + canvas.height / 2 };
    expect(Math.abs(target.x - middle.x)).toBeLessThan(canvas.width / 4);
    expect(Math.abs(target.y - middle.y)).toBeLessThan(canvas.height / 4);
    for (const pub of venues) {
      const pick = await projectOnMap(page, [pub.lng, pub.lat]);
      expect(Math.hypot(target.x - middle.x, target.y - middle.y)).toBeLessThan(Math.hypot(pick.x - middle.x, pick.y - middle.y));
    }

    // "The second one": pick 2 pulses, its card shows, and the map moves to it.
    await answered(call("map_focus_pick", { number: 2 }));
    await expect(page.getByRole("button", { name: `2. ${cards[1]!.title}`, exact: true })).toHaveAttribute("data-speaking", "");
    await expect(page.locator(".palVoiceBarPick")).toContainText("£6.40");
    await settled();
    const focused = await camera();
    expect(focused.zoom).toBeGreaterThan(camden.zoom + 1);
    expect(Math.abs(focused.center[1] - venues[1]!.lat)).toBeLessThan(0.0015);
    expect(Math.abs(focused.center[0] - venues[1]!.lng)).toBeLessThan(0.0015);
    const second = (await picks())!.picks.find((pick) => pick.number === 2)!;
    expect(second.x).toBeGreaterThan(0);
    expect(second.x).toBeLessThan(width);
    expect(second.y).toBeGreaterThan(0);
    expect(second.y).toBeLessThan(844);

    // A pick the map does not show changes nothing. The agent learns what the map has from the tool result alone.
    const refused = call("map_focus_pick", { number: 5 });
    await answered(refused);
    expect(sent.find((event) => event.type === "client_tool_result" && event.tool_call_id === refused)?.result)
      .toBe("The map could not show pick 5. 2 picks are on the map.");
    expect(sent.filter((event) => event.type === "contextual_update")).toEqual([]);
    expect((await picks())?.speaking).toBe(2);

    // "Open it": the pick's browse-only sheet opens and the call carries on.
    await answered(call("map_open_pick_sheet", { number: 1 }));
    await expect(page).toHaveURL(new RegExp(`sel=${venues[0]!.id}`), { timeout: 10_000 });
    await expect(page.getByRole("dialog").getByRole("heading", { name: cards[0]!.title })).toBeVisible();
    await page.getByRole("button", { name: "Close pub detail", exact: true }).click();

    // "Clear the map": the picks and the fade go.
    await answered(call("map_clear", {}));
    await expect.poll(async () => (await picks())?.picks.length).toBe(0);
    await expect(page.locator(".palPicksActive")).toHaveCount(0);
    await expect(page.getByRole("region", { name: "Voice chat with Ripley" }).getByRole("status")).toHaveText(/Ripley is (listening|talking)/);
    await testInfo.attach("step7-socket-from-browser", { body: JSON.stringify(sent.filter((event) => event.type !== "user_audio_chunk")), contentType: "application/json" });
    await page.getByRole("button", { name: "End", exact: true }).click();
  });
}

// Phones open the Pal sheet in the top bar. Wider maps also have an in-place voice chip.
// The chip rides the deferred shell, which waits 30 s on the web; tests release it at once.
const releaseDeferredShell = (page: Page) => page.addInitScript(() => localStorage.setItem("pubmax:e2e-defer-shell:v1", "now"));
