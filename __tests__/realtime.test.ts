import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The Realtime helper (issue #37) has a SIGNAL-ONLY contract: on a private
// broadcast the helper invokes the caller's nudge and NEVER hands over a payload
// (which would leak a hidden/anonymous drop, bypassing #29). We assert this with
// a fake channel that captures the registered handler and fires it with a raw
// row — the nudge must receive NOTHING from that row.
//
// authClient is mocked so no real Supabase env / browser is needed.

// ── Fake browser client + channel ────────────────────────────────────────────
type ChangeHandler = (payload: unknown) => void;

let capturedHandler: ChangeHandler | null = null;
let capturedEvent: string | null = null;
let capturedChannel: { name: string; privateChannel: boolean | undefined } | null = null;
let subscribeCb: ((status: string) => void) | null = null;
let removed = false;
let initialSession: object | null = {};
let authRemoved = false;
let clientReady = true;
let loadClient = () => Promise.resolve(fakeSupabase);

function makeFakeChannel() {
  return {
    on(event: string, _filter: unknown, handler: ChangeHandler) {
      capturedEvent = event;
      capturedHandler = handler;
      return this;
    },
    subscribe(cb: (status: string) => void) {
      subscribeCb = cb;
      return this;
    },
  };
}

const fakeSupabase = {
  auth: {
    onAuthStateChange(callback: (_event: string, session: object | null) => void) {
      queueMicrotask(() => callback("INITIAL_SESSION", initialSession));
      return { data: { subscription: { unsubscribe: () => { authRemoved = true; } } } };
    },
  },
  channel: (name: string, opts?: { config?: { private?: boolean } }) => {
    capturedChannel = { name, privateChannel: opts?.config?.private };
    return makeFakeChannel();
  },
  removeChannel: () => {
    removed = true;
  },
};

vi.mock("@/lib/authClient", () => ({
  getSupabaseBrowser: () => clientReady ? fakeSupabase : null,
  ensureSupabaseBrowserForSession: () => loadClient(),
  isAuthConfigured: () => true,
}));

// Imported AFTER the mock is registered.
import { PINT_DROPS_LIVE_EVENT, PINT_DROPS_LIVE_TOPIC } from "@/lib/pintDropsTopics";
import {
  subscribeToComments,
  subscribeToNewDrops,
} from "@/lib/realtime";

beforeEach(() => {
  vi.stubGlobal("window", {});
  initialSession = {};
  authRemoved = false;
  clientReady = true;
  loadClient = () => Promise.resolve(fakeSupabase);
  capturedHandler = null;
  capturedEvent = null;
  capturedChannel = null;
  subscribeCb = null;
  removed = false;
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("subscribeToNewDrops — SIGNAL ONLY", () => {
  it("fires the nudge on a private broadcast WITHOUT passing the payload", async () => {
    const nudge = vi.fn();
    const unsub = subscribeToNewDrops(nudge);
    await vi.advanceTimersByTimeAsync(0);
    // Simulate a successful channel join so the watchdog is cancelled.
    subscribeCb?.("SUBSCRIBED");
    expect(capturedHandler).toBeTypeOf("function");
    expect(capturedEvent).toBe("broadcast");
    expect(capturedChannel).toEqual({
      name: PINT_DROPS_LIVE_TOPIC,
      privateChannel: true,
    });
    expect(PINT_DROPS_LIVE_EVENT).toBe("drop");

    // A payload must not become arguments, even when it carries the raw row.
    capturedHandler?.({
      eventType: "INSERT",
      new: { id: "d1", handle: "secret-user", visibility: "anonymous" },
    });

    // The nudge was called — but with NO arguments (signal, not content).
    expect(nudge).toHaveBeenCalledTimes(1);
    expect(nudge.mock.calls[0]).toHaveLength(0);

    unsub();
    expect(removed).toBe(true);
    expect(authRemoved).toBe(true);
  });
});

describe("subscribeToComments", () => {
  beforeEach(() => {
    vi.stubGlobal("window", {});
  });

  it("polls the filtered API even when a Realtime channel could report subscribed", () => {
    const nudge = vi.fn();
    const unsub = subscribeToComments("drop-1", nudge);

    expect(capturedHandler).toBeNull();
    expect(subscribeCb).toBeNull();
    vi.advanceTimersByTime(30_000);
    expect(nudge).toHaveBeenCalledTimes(1);
    expect(nudge.mock.calls[0]).toHaveLength(0);

    unsub();
    vi.advanceTimersByTime(30_000);
    expect(nudge).toHaveBeenCalledTimes(1);
  });
});

describe("subscribeToNewDrops: a hidden tab and the live channel", () => {
  type FakeDocument = EventTarget & { visibilityState: "visible" | "hidden" };
  let page: FakeDocument;

  function setVisibility(state: "visible" | "hidden") {
    page.visibilityState = state;
    page.dispatchEvent(new Event("visibilitychange"));
  }

  async function coldClientHiddenTickThenJoin(poll: () => void) {
    page = Object.assign(new EventTarget(), { visibilityState: "visible" as const });
    vi.stubGlobal("document", page);
    clientReady = false;
    let loaded!: (value: typeof fakeSupabase) => void;
    loadClient = () => new Promise((resolve) => { loaded = resolve; });
    const unsub = subscribeToNewDrops(vi.fn(), { poll });
    setVisibility("hidden");
    await vi.advanceTimersByTimeAsync(30_000);
    expect(poll).not.toHaveBeenCalled();
    loaded(fakeSupabase);
    await vi.advanceTimersByTimeAsync(0);
    subscribeCb?.("SUBSCRIBED");
    return unsub;
  }

  it("runs a poll the hidden tab held once on return, after the channel joined", async () => {
    const poll = vi.fn();
    const unsub = await coldClientHiddenTickThenJoin(poll);

    setVisibility("visible");
    expect(poll).toHaveBeenCalledTimes(1);

    // The channel carries changes from here on, so the poll does not resume.
    await vi.advanceTimersByTimeAsync(60_000);
    setVisibility("hidden");
    setVisibility("visible");
    expect(poll).toHaveBeenCalledTimes(1);
    unsub();
  });
});
