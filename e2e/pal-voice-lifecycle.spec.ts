import { expect, test, type Page, type WebSocketRoute } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";
import { openPalVoice } from "./helpers/palVoice";
import { inRealTab } from "./helpers/realTab";
import { DEFAULT_PAL_DRAFT } from "../lib/pubPal";
import { ACCOUNTS, installAuthDoubles } from "./helpers/authDoubles";
import { installDeterministicMapBasemap } from "./helpers/mapNetworkFixtures";

// D5 and the R1 decision are the oracle: leaving ends the call, permission
// inactivity does not, and returning requires an explicit Carry on tap.
// Only the provider and native bridge are disposable boundary doubles. The
// mounted product, ElevenLabs SDK, browser microphone and worklets are real.
const evidence = process.env.PUBMAX_LIFECYCLE_EVIDENCE_DIR ?? "artifacts/pal-voice-lifecycle";
test.beforeAll(async () => { await mkdir(evidence, { recursive: true }); });

test("cancelling during permission wait stops the tap chime and prevents a late connection", async ({ page, context }) => {
  await context.grantPermissions(["microphone"]);
  await page.addInitScript(() => {
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      if (this.src.endsWith("/sounds/pal/voice-start.mp3")) Object.assign(window, { cancelledStartChime: this });
      return play.call(this);
    };
  });
  const app = await setup(page, false, true);
  await app.start();
  await expect.poll(() => page.evaluate(() => window.lifecycleProbe.microphoneCalls)).toBe(1);
  await page.getByRole("button", { name: "Cancel voice startup" }).click();
  const chime = await page.evaluate(() => {
    const audio = (window as Window & { cancelledStartChime?: HTMLMediaElement }).cancelledStartChime;
    return { requested: Boolean(audio), paused: audio?.paused };
  });
  expect(chime).toEqual({ requested: true, paused: true });
  await page.evaluate(() => window.lifecycleProbe.allowMicrophone?.());
  await expect.poll(() => page.evaluate(() => window.lifecycleProbe.tracks.length)).toBe(1);
  await stopped(page);
  expect(app.grants()).toBe(0);
  expect(app.sockets()).toBe(0);
  await page.screenshot({ path: `${evidence}/cancelled-tap-chime.png`, fullPage: true });
  await writeFile(`${evidence}/cancelled-tap-chime.json`, JSON.stringify({ chime, grants: app.grants(), sockets: app.sockets() }, null, 2));
});

// Full Chromium supports the fake microphone on macOS. The headless shell does not.
test.use({ channel: "chromium", serviceWorkers: "block", launchOptions: { args: ["--use-fake-device-for-media-stream"] } }); // A service worker fetches chunks past page.route().

type Probe = {
  microphoneCalls: number;
  tracks: MediaStreamTrack[];
  listeners: Record<string, ((data?: unknown) => void)[]>;
  allowMicrophone?: () => void;
};

declare global { interface Window { lifecycleProbe: Probe } }

async function setup(page: Page, native = false, deferMicrophone = false, clock = false) {
  await page.addInitScript(({ native, deferMicrophone }) => {
    const probe: Probe = window.lifecycleProbe = { microphoneCalls: 0, tracks: [], listeners: {} };
    const gum = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      probe.microphoneCalls++;
      if (deferMicrophone && probe.microphoneCalls === 1) await new Promise<void>(resolve => { probe.allowMicrophone = resolve; });
      const stream = await gum(constraints);
      probe.tracks.push(...stream.getTracks());
      return stream;
    };
    if (native) {
      Object.assign(window, {
        CapacitorCustomPlatform: { name: "ios" },
        Capacitor: {
          isNativePlatform: () => true,
          getPlatform: () => "ios",
          PluginHeaders: [{ name: "App", methods: [{ name: "addListener", rtype: "callback" }, { name: "removeListener", rtype: "promise" }] }],
          nativeCallback: (_plugin: string, method: string, options: { eventName: string }, callback: (data?: unknown) => void) => {
            if (method === "addListener") (probe.listeners[options.eventName] ??= []).push(callback);
            return String(probe.listeners[options.eventName]?.length ?? 0);
          },
          nativePromise: async () => undefined,
        },
      });
    }
    localStorage.setItem("pubmax-theme", "light");
    localStorage.setItem("pubmax-tour-v1-done", "1");
    localStorage.setItem("pubmax:first-run-welcome:v1", "1");
    localStorage.setItem("pubmaxx:analytics-consent:v1", "denied");
    localStorage.setItem("pubmax:identityNudge:dismissedAt:v1", String(Date.now()));
    localStorage.setItem("pubmaxx.pub-pal-route-activation.v1", JSON.stringify({ version: 1, activatedAt: new Date().toISOString() }));
  }, { native, deferMicrophone });
  const auth = await installAuthDoubles(page);
  await page.goto(new URL("/about", String(test.info().project.use.baseURL)).href);
  await expect(page.locator('[data-auth-resolved="true"]').first()).toBeVisible();
  await auth.signedInAs("A");
  const stamp = "2026-11-09T12:00:00.000Z";
  const pal = {
    id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", ownerId: ACCOUNTS.A.id, name: "Ripley",
    appearance: DEFAULT_PAL_DRAFT.appearance,
    personality: DEFAULT_PAL_DRAFT.personality, voice: DEFAULT_PAL_DRAFT.voice,
    muted: false, hidden: false, masteryPoints: 0, createdAt: stamp, updatedAt: stamp,
  };
  await page.route("**/api/pub-pal", route => route.fulfill({ json: { pal } }));
  await page.route("**/api/pub-pal/memories", route => route.fulfill({ json: { memories: [] } }));
  await page.route("**/api/pub-pal/tool-turn", route => route.fulfill({ status: 204 }));
  const events: unknown[] = [];
  page.on("request", request => {
    const url = new URL(request.url());
    if (url.pathname === "/api/pub-pal" || url.pathname.startsWith("/auth/v1")) events.push({ network: url.pathname, method: request.method(), at: Date.now() });
  });
  let grants = 0;
  let releases = 0;
  let closed = 0;
  let sockets = 0;
  let holdMetadata = false;
  let pendingMetadata: (() => void) | undefined;
  let nextGrantStatus = 200;
  let nextUsedMinutes: number | null | undefined;
  await page.route("**/api/pub-pal/voice-token", route => {
    if (route.request().method() === "GET") return route.fulfill({ json: { available: true, retention: "provider_default" } });
    const body = route.request().postDataJSON();
    events.push({ request: body, at: Date.now() });
    if (body?.action === "release") { releases++; return route.fulfill({ status: 204 }); }
    grants++;
    const status = nextGrantStatus;
    nextGrantStatus = 200;
    if (status !== 200) return route.fulfill({ status, json: { error: "Disposable voice service unavailable" } });
    return route.fulfill({ json: { signedUrl: "wss://api.elevenlabs.io/v1/convai/conversation?agent_id=disposable", conversationId: `conv_lifecycle_${grants}`, maxSessionSeconds: 180, usedMinutes: nextUsedMinutes === undefined ? 3 * grants : nextUsedMinutes, overrides: { firstMessage: "Evening. Where are we drinking?" } } });
  });
  let socket: WebSocketRoute;
  const sent: { type?: string; text?: string; conversation_config_override?: { agent?: { first_message?: string } } }[] = [];
  await page.routeWebSocket(/api\.elevenlabs\.io/, ws => {
    socket = ws;
    sockets++;
    ws.onClose(() => { closed++; events.push({ socketClosed: closed, at: Date.now() }); });
    ws.onMessage(message => {
      const event = JSON.parse(String(message));
      sent.push(event);
      if (event.type !== "conversation_initiation_client_data") return;
      const complete = () => ws.send(JSON.stringify({ type: "conversation_initiation_metadata", conversation_initiation_metadata_event: {
        conversation_id: `conv_lifecycle_${grants}`, agent_output_audio_format: "pcm_16000", user_input_audio_format: "pcm_16000",
      } }));
      if (holdMetadata) pendingMetadata = complete;
      else complete();
    });
  });
  await page.reload();
  const start = await openPalVoice(page);
  if (clock) await page.clock.install();
  return {
    start: () => start.click(),
    connected: async () => { await expect(page.getByRole("status").filter({ hasText: /Pal is (listening|talking)/ })).toBeVisible(); },
    say: (text: string) => socket.send(JSON.stringify({ type: "agent_response", agent_response_event: { agent_response: text, event_id: 1 } })),
    hear: (text: string) => socket.send(JSON.stringify({ type: "user_transcript", user_transcription_event: { user_transcript: text, event_id: 2 } })),
    sent: () => sent,
    send: (event: unknown) => socket.send(JSON.stringify(event)),
    dropStartup: async () => {
      holdMetadata = false;
      pendingMetadata = undefined;
      await socket.close({ code: 1011, reason: "Disposable provider startup failure" });
    },
    refuseNextGrant: (status: number) => { nextGrantStatus = status; },
    useMinutes: (minutes: number | null) => { nextUsedMinutes = minutes; },
    speak: () => {
      const audio = Buffer.alloc(16_000);
      for (let i = 0; i < 8_000; i++) audio.writeInt16LE(Math.round(Math.sin(2 * Math.PI * 220 * i / 16_000) * 8_000), i * 2);
      socket.send(JSON.stringify({ type: "audio", audio_event: { audio_base_64: audio.toString("base64"), event_id: 1 } }));
    },
    grants: () => grants, releases: () => releases, closed: () => closed, sockets: () => sockets,
    hold: () => { holdMetadata = true; },
    pending: () => Boolean(pendingMetadata),
    finish: () => { holdMetadata = false; pendingMetadata?.(); },
    save: async (name: string) => writeFile(`${evidence}/${name}.json`, JSON.stringify({ grants, releases, closed, sockets, sent, microphoneCalls: await page.evaluate(() => window.lifecycleProbe.microphoneCalls), lateInputResult: await page.evaluate(() => (window as Window & { lateInputResult?: string }).lateInputResult ?? null), events, visibleButtons: await page.getByRole("button").allTextContents(), transcript: await page.getByRole("log", { name: "Voice chat transcript" }).allTextContents(), visibility: await page.evaluate(() => document.visibilityState), tracks: await page.evaluate(() => window.lifecycleProbe.tracks.map(track => ({ kind: track.kind, state: track.readyState }))) }, null, 2)),
  };
}

async function nativeEvent(page: Page, event: string, data?: unknown) {
  await page.evaluate(({ event, data }) => window.lifecycleProbe.listeners[event]?.forEach(listener => listener(data)), { event, data });
}

async function stopped(page: Page) {
  await expect.poll(() => page.evaluate(() => window.lifecycleProbe.tracks.every(track => track.readyState === "ended"))).toBe(true);
}

async function recommend(app: Awaited<ReturnType<typeof setup>>) {
  app.hear("Cheap pints in Soho");
  app.send({ type: "agent_tool_request", agent_tool_request: { tool_name: "search_venues", tool_call_id: "retained-pub", event_id: 2 } });
  app.send({ type: "agent_tool_response_full_payload", agent_tool_response_full_payload: {
    tool_name: "search_venues", tool_call_id: "retained-pub", event_id: 2, is_error: false, is_called: true,
    full_tool_result: JSON.stringify({ result: { ok: true, tool: "search_venues", answerHint: "A disposable pub recommendation.",
      cards: [{ key: "retained", venueId: "qa-pub", title: "Disposable QA Pub", place: "Soho", note: "Test service data", price: 5.2,
        provenance: { kind: "directory", label: "Disposable provider fixture, 11 November 2026" } }],
      data: { venues: [{ id: "qa-pub", lat: 51.513, lng: -0.134 }] },
    } }),
  } });
}

for (const failure of ["grant", "sdk", "cancel"] as const) {
  test(`Carry on retains the previous call after ${failure} startup failure and can retry`, async ({ page, context }) => {
    await context.grantPermissions(["microphone"]);
    await installDeterministicMapBasemap(page);
    const app = await setup(page, false, false, true);
    await app.start(); await app.connected();
    await recommend(app);
    await expect(page.getByRole("list", { name: "Pubs from the voice answer" })).toContainText("Disposable QA Pub");
    await page.clock.fastForward(180_000);
    await expect(page.getByRole("button", { name: "Carry on", exact: true })).toBeVisible();
    if (failure === "grant") app.refuseNextGrant(503);
    else { app.useMinutes(12); app.hold(); }
    await page.getByRole("button", { name: "Carry on", exact: true }).click();
    if (failure !== "grant") {
      await expect.poll(app.pending).toBe(true);
      if (failure === "cancel") await page.getByRole("button", { name: "Cancel voice startup" }).click();
      else await app.dropStartup();
      if (failure === "cancel") app.finish();
    }
    await expect(page.getByRole("button", { name: "Carry on", exact: true })).toBeEnabled();
    await expect(page.getByRole("log", { name: "Voice chat transcript" })).toContainText("Cheap pints in Soho");
    await expect(page.getByRole("list", { name: "Pubs from the voice answer" })).toContainText("Disposable QA Pub");
    await expect(page.getByText(`At least ${failure === "grant" ? 27 : 18} minutes of voice left this month`, { exact: true })).toBeVisible();
    await page.screenshot({ path: `${evidence}/resume-${failure}-retained.png`, fullPage: true });
    await page.getByRole("button", { name: "Carry on", exact: true }).click();
    await app.connected();
    expect(app.sent().filter(event => event.type === "conversation_initiation_client_data").at(-1)?.conversation_config_override?.agent?.first_message).toBe("Right, where were we?");
    await expect.poll(() => app.sent().filter(event => event.type === "contextual_update").map(event => event.text).join(" ")).toContain("Cheap pints in Soho");
    await page.getByRole("button", { name: "End", exact: true }).click();
    await stopped(page); await app.save(`resume-${failure}`);
  });
}

for (const width of [390, 768, 1440]) {
  test(`${width}px: background ends a connected call, preserves transcript and Carry on resumes it`, async ({ page, context }) => {
    await page.setViewportSize({ width, height: 950 });
    await context.grantPermissions(["microphone"]);
    const app = await setup(page, true);
    await expect.poll(() => page.evaluate(() => window.lifecycleProbe.listeners.pause?.length ?? 0)).toBeGreaterThan(0);
    await app.start(); await app.connected();
    app.say("Evening. Where are we drinking?");
    await expect(page.getByRole("log", { name: "Voice chat transcript" })).toContainText("Evening. Where are we drinking?");
    app.hear("Cheap pints in Soho");
    await expect(page.getByRole("log", { name: "Voice chat transcript" })).toContainText("Cheap pints in Soho");
    await page.screenshot({ path: `${evidence}/connected-${width}.png`, fullPage: true });
    await nativeEvent(page, "pause");
    await nativeEvent(page, "pause");
    await expect(page.getByRole("button", { name: "Carry on", exact: true })).toBeVisible();
    await stopped(page);
    await expect.poll(app.releases).toBe(1);
    await expect.poll(app.closed).toBe(1);
    await nativeEvent(page, "resume");
    expect(app.grants()).toBe(1);
    await expect(page.getByRole("log", { name: "Voice chat transcript" })).toContainText("Evening. Where are we drinking?");
    await page.screenshot({ path: `${evidence}/carry-on-${width}.png`, fullPage: true });
    await expect(page.getByText("At least 27 minutes of voice left this month", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Carry on", exact: true }).click();
    await app.connected();
    expect(app.grants()).toBe(2);
    await expect(page.getByRole("log", { name: "Voice chat transcript" })).toContainText("Evening. Where are we drinking?");
    const starts = app.sent().filter(event => event.type === "conversation_initiation_client_data");
    expect(starts.at(-1)?.conversation_config_override?.agent?.first_message).toBe("Right, where were we?");
    await expect.poll(() => app.sent().filter(event => event.type === "contextual_update").map(event => event.text).join(" "))
      .toContain("Cheap pints in Soho");
    await page.getByRole("button", { name: "End", exact: true }).click();
    await stopped(page);
    await expect.poll(app.releases).toBe(2);
    await app.save(`background-${width}`);
  });
}

// The page clock jumps to the call's last stretch. The socket and audio stay real.
for (const width of [390, 1440]) {
  test(`${width}px: the Pal is told to wrap up, the last seconds count down, and the cap keeps the call on screen`, async ({ page, context }) => {
    await page.setViewportSize({ width, height: 950 });
    await context.grantPermissions(["microphone"]);
    const app = await setup(page, false, false, true);
    await app.start(); await app.connected();
    app.hear("Cheap pints in Soho");
    await expect(page.getByRole("log", { name: "Voice chat transcript" })).toContainText("Cheap pints in Soho");
    await expect(page.getByRole("timer")).toBeHidden();
    await page.clock.fastForward(150_000);
    await expect(page.getByRole("timer")).toBeVisible();
    await expect.poll(() => app.sent().filter(event => event.type === "contextual_update").map(event => event.text))
      .toContain("About 30 seconds are left in this call. Finish the answer in one short sentence.");
    await page.screenshot({ path: `${evidence}/countdown-${width}.png`, fullPage: true });
    await page.clock.fastForward(30_000);
    await expect(page.getByRole("button", { name: "Carry on", exact: true })).toBeVisible();
    await expect(page.getByRole("timer")).toBeHidden();
    await expect(page.getByRole("log", { name: "Voice chat transcript" })).toContainText("Cheap pints in Soho");
    await expect(page.getByText("At least 27 minutes of voice left this month", { exact: true })).toBeVisible();
    await page.screenshot({ path: `${evidence}/cap-ended-${width}.png`, fullPage: true });
    await stopped(page);
    await expect.poll(app.releases).toBe(1);
  });
}

test("a deferred first microphone request keeps starting through foreground inactive", async ({ page, context }) => {
  await context.grantPermissions(["microphone"]);
  const app = await setup(page, true, true);
  await app.start();
  await expect.poll(() => page.evaluate(() => window.lifecycleProbe.microphoneCalls)).toBe(1);
  await expect(page.getByRole("button", { name: "Starting", exact: true })).toBeVisible();
  await nativeEvent(page, "appStateChange", { isActive: false });
  await expect(page.getByRole("button", { name: "Starting", exact: true })).toBeVisible();
  await page.screenshot({ path: `${evidence}/permission-pending.png`, fullPage: true });
  await nativeEvent(page, "appStateChange", { isActive: true });
  await page.evaluate(() => window.lifecycleProbe.allowMicrophone?.());
  await app.connected();
  expect(app.grants()).toBe(1);
  expect(app.releases()).toBe(0);
  await page.screenshot({ path: `${evidence}/permission-connected.png`, fullPage: true });
  await page.getByRole("button", { name: "End", exact: true }).click();
  await stopped(page); await app.save("permission");
});

test("background while the first microphone request is pending cancels without a provider grant", async ({ page, context }) => {
  await context.grantPermissions(["microphone"]);
  const app = await setup(page, true, true);
  await app.start();
  await expect.poll(() => page.evaluate(() => window.lifecycleProbe.microphoneCalls)).toBe(1);
  await nativeEvent(page, "pause");
  await page.evaluate(() => window.lifecycleProbe.allowMicrophone?.());
  await expect(page.getByRole("button", { name: "Start voice chat", exact: true })).toBeEnabled();
  await expect.poll(() => page.evaluate(() => window.lifecycleProbe.tracks.length)).toBe(1);
  await stopped(page);
  expect(app.grants()).toBe(0);
  await app.save("pending-permission-background");
});

test("a real browser tab hide ends the call and returning offers Carry on without restarting", async () => {
  await inRealTab("tab", 32168, async (page, context) => {
    const app = await setup(page);
    await expect.poll(() => page.evaluate(() => document.visibilityState)).toBe("visible");
    await app.start(); await app.connected();
    app.say("Your conversation stays here when you return.");
    await expect(page.getByRole("log", { name: "Voice chat transcript" })).toContainText("Your conversation stays here when you return.");
    await page.screenshot({ path: `${evidence}/real-tab-connected.png`, fullPage: true });
    const { targetInfo } = await (await context.newCDPSession(page)).send("Target.getTargetInfo");
    const session = await context.browser()!.newBrowserCDPSession();
    const { targetId } = await session.send("Target.createTarget", { url: "about:blank", browserContextId: targetInfo.browserContextId, newWindow: false, background: false });
    await session.send("Target.activateTarget", { targetId });
    await expect.poll(() => page.evaluate(() => document.visibilityState)).toBe("hidden");
    await expect.poll(app.releases).toBe(1);
    await expect.poll(app.closed).toBe(1);
    await stopped(page);
    await session.send("Target.closeTarget", { targetId });
    await session.send("Target.activateTarget", { targetId: targetInfo.targetId });
    await expect.poll(() => page.evaluate(() => document.visibilityState)).toBe("visible");
    await page.screenshot({ path: `${evidence}/real-tab-returned.png`, fullPage: true });
    await app.save("real-tab-returned");
    await expect(page.getByRole("button", { name: "Carry on", exact: true })).toBeVisible();
    expect(app.grants()).toBe(1);
    await page.getByRole("button", { name: "Carry on", exact: true }).click();
    await app.connected();
    expect(app.grants()).toBe(2);
    await expect(page.getByRole("log", { name: "Voice chat transcript" })).toContainText("Your conversation stays here when you return.");
    await page.getByRole("button", { name: "End", exact: true }).click();
    await stopped(page);
    await expect.poll(app.releases).toBe(2);
    await app.save("real-tab-background");
  });
});

// The cancellation decisions are the oracle. Provider timing and browser media
// delivery are controlled here, but all requests use the mounted app and SDK.
test("Cancel stops SDK tracks immediately and a retry waits for the old SDK startup", async ({ page, context }) => {
  await context.grantPermissions(["microphone"]);
  const app = await setup(page); app.hold();
  await app.start();
  await expect.poll(app.pending).toBe(true);
  await expect.poll(() => page.evaluate(() => window.lifecycleProbe.tracks.some(track => track.readyState === "live"))).toBe(true);
  await page.getByRole("button", { name: "Cancel voice startup" }).click();
  await stopped(page);
  await expect.poll(app.releases).toBe(1);
  await app.start();
  await expect.poll(app.grants).toBe(2);
  expect(app.closed()).toBe(0);
  expect(app.sockets()).toBe(1);
  expect(await page.evaluate(() => window.lifecycleProbe.microphoneCalls)).toBe(3);
  await expect(page.getByRole("button", { name: "Cancel voice startup" })).toBeVisible();
  const refusal = await page.evaluate(async () => {
    try { await navigator.mediaDevices.getUserMedia({ audio: true }); return "opened"; }
    catch (error) { return (error as DOMException).name; }
  });
  expect(refusal).toBe("AbortError");
  await page.screenshot({ path: `${evidence}/retry-waiting.png`, fullPage: true });
  app.finish();
  await app.connected();
  expect(app.sockets()).toBe(2);
  await expect.poll(app.closed).toBe(1);
  await page.getByRole("button", { name: "End", exact: true }).click();
  await stopped(page);
  await expect.poll(app.releases).toBe(2);
  await app.save("cancel-retry");
});

test("a real SDK microphone stream delivered after Cancel is stopped", async ({ page, context }) => {
  await context.grantPermissions(["microphone"]);
  const app = await setup(page);
  await page.evaluate(() => {
    const media = navigator.mediaDevices;
    const original = media.getUserMedia.bind(media);
    let calls = 0;
    media.getUserMedia = async constraints => {
      const stream = await original(constraints);
      if (++calls === 2) await new Promise<void>(resolve => { window.lifecycleProbe.allowMicrophone = resolve; });
      return stream;
    };
  });
  await app.start();
  await expect.poll(() => page.evaluate(() => Boolean(window.lifecycleProbe.allowMicrophone))).toBe(true);
  await page.getByRole("button", { name: "Cancel voice startup" }).click();
  await page.evaluate(() => window.lifecycleProbe.allowMicrophone?.());
  await stopped(page);
  await expect.poll(app.releases).toBe(1);
  expect(app.grants()).toBe(1);
  expect(app.pending()).toBe(false);
  await page.screenshot({ path: `${evidence}/late-media-cancelled.png`, fullPage: true });
  await app.save("late-media-cancelled");
});
