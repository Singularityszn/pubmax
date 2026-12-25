// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { getSupabaseBrowser, ensureSupabaseBrowser, isAuthConfigured } = vi.hoisted(() => ({
  getSupabaseBrowser: vi.fn(),
  ensureSupabaseBrowser: vi.fn(),
  isAuthConfigured: vi.fn(),
}));

vi.mock("@/lib/authClient", () => ({
  getSupabaseBrowser,
  ensureSupabaseBrowserForSession: ensureSupabaseBrowser,
  isAuthConfigured,
}));

import {
  messagesReattachDelayMs,
  subscribeToInbox as subscribeToInboxReal,
  subscribeToMessages,
} from "@/lib/messagesRealtime";
import { messagesInboxTopic, messagesThreadTopic } from "@/lib/messagesTopics";
import { defined } from "@/__tests__/helpers/defined";

const inboxCleanups: Array<() => void> = [];
function subscribeToInbox(...args: Parameters<typeof subscribeToInboxReal>) {
  const cleanup = subscribeToInboxReal(...args);
  inboxCleanups.push(cleanup);
  return cleanup;
}

type StatusCallback = (status: string) => void;
type SignalCallback = () => void;

function realtimeFixture(options?: { removeChannel?: (channel: unknown) => void }) {
  const signals = new Map<string, SignalCallback>();
  let status: StatusCallback = () => {};
  const channel = {
    on: vi.fn((_kind: string, filter: { event: string }, callback: SignalCallback) => {
      signals.set(filter.event, callback);
      return channel;
    }),
    subscribe: vi.fn((callback: StatusCallback) => {
      status = callback;
      return channel;
    }),
  };
  const removeChannel = vi.fn(options?.removeChannel ?? (() => {}));
  const client = {
    // Typed by its CALL SIGNATURE rather than its parameters: the topic and the
    // channel config are both part of what the subscriber promises, and the
    // assertions read them off `mock.calls`.
    channel: vi.fn<(topic: string, options?: { config?: { private?: boolean } }) => typeof channel>(
      () => channel,
    ),
    removeChannel,
  };
  return {
    channel,
    client,
    removeChannel,
    emit: (event: string) => signals.get(event)?.(),
    events: () => [...signals.keys()],
    emitStatus: (nextStatus: string) => status(nextStatus),
  };
}

let visibility: DocumentVisibilityState = "visible";

beforeEach(() => {
  vi.useFakeTimers();
  getSupabaseBrowser.mockReset();
  ensureSupabaseBrowser.mockReset();
  isAuthConfigured.mockReset();
  isAuthConfigured.mockReturnValue(true);
  ensureSupabaseBrowser.mockImplementation(() => new Promise(() => {}));
  visibility = "visible";
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => visibility,
  });
});

afterEach(() => {
  for (const cleanup of inboxCleanups.splice(0)) cleanup();
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe("message realtime subscription", () => {
  it("listens for BROADCAST signals on the thread topic, never a table row, and emits no payload", () => {
    const fixture = realtimeFixture();
    const onMessage = vi.fn();
    getSupabaseBrowser.mockReturnValue(fixture.client);

    const unsubscribe = subscribeToMessages("conversation-42", onMessage);

    expect(fixture.client.channel).toHaveBeenCalledWith(messagesThreadTopic("conversation-42"), {
      config: { private: true },
    });
    for (const call of fixture.channel.on.mock.calls) {
      expect(call[0]).toBe("broadcast");
    }
    expect(fixture.events().sort()).toEqual(["message", "read"]);

    fixture.emit("message");
    fixture.emit("read");
    expect(onMessage).toHaveBeenCalledTimes(2);
    expect(onMessage).toHaveBeenCalledWith();

    unsubscribe();
    fixture.emit("message");
    expect(onMessage).toHaveBeenCalledTimes(2);
    expect(fixture.removeChannel).toHaveBeenCalledWith(fixture.channel);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// F-1 / fix task 32 - EVERY messaging channel is PRIVATE.
//
// A Supabase public channel authorises on the API key alone and this client is
// built from the public one, so a public `live:inbox:<handle>` was a live
// activity oracle on any named account. `private: true` is what makes
// supabase-js send this browser's own JWT, which the policy in migration 0148
// then judges. It is checked on BOTH lanes because a channel opened public
// here would hear nothing at all: the server broadcasts private.
// ─────────────────────────────────────────────────────────────────────────────
describe("messaging channels are private", () => {
  it("opens the thread channel private, so the browser's own JWT decides", () => {
    const fixture = realtimeFixture();
    getSupabaseBrowser.mockReturnValue(fixture.client);

    const unsubscribe = subscribeToMessages("conversation-9", vi.fn(), { poll: vi.fn() });

    const [, config] = defined(fixture.client.channel.mock.calls[0]);
    expect(config).toEqual({ config: { private: true } });
    unsubscribe();
  });

  it("opens the inbox channel private too - the topic a stranger could enumerate", () => {
    const fixture = realtimeFixture();
    getSupabaseBrowser.mockReturnValue(fixture.client);

    const unsubscribe = subscribeToInbox("ken", vi.fn(), { poll: vi.fn() });

    const [topic, config] = defined(fixture.client.channel.mock.calls[0]);
    expect(topic).toBe(messagesInboxTopic("ken"));
    expect(config).toEqual({ config: { private: true } });
    unsubscribe();
  });

  it("keeps the channel private on every re-attach after an error", () => {
    const fixture = realtimeFixture();
    let statusCallback: StatusCallback = () => {};
    fixture.channel.subscribe.mockImplementation((callback: StatusCallback) => {
      statusCallback = callback;
      return fixture.channel;
    });
    getSupabaseBrowser.mockReturnValue(fixture.client);

    const unsubscribe = subscribeToMessages("conversation-9", vi.fn(), { poll: vi.fn() });
    statusCallback("CHANNEL_ERROR");
    vi.advanceTimersByTime(messagesReattachDelayMs(1));

    expect(fixture.client.channel).toHaveBeenCalledTimes(2);
    for (const call of fixture.client.channel.mock.calls) {
      expect(call[1]).toEqual({ config: { private: true } });
    }
    unsubscribe();
  });
});
