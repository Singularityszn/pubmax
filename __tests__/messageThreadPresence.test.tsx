// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const account = vi.hoisted(() => ({ bearer: "", owns: true, revision: 0, credentials: null as Promise<string | null> | null, subscription: null as Promise<string | null> | null }));
vi.mock("@/components/auth/AuthProvider", () => ({ useAuth: () => ({ user: { id: "presence-owner" } }) }));
vi.mock("@/lib/authClient", () => ({ getAccessToken: async () => account.credentials ?? account.bearer }));
vi.mock("@/lib/authProviderRevision", () => ({ providerOwnsSession: () => account.owns, readProviderAccountSignal: () => new AbortController().signal }));
vi.mock("@/lib/messageNotificationClient", () => ({ MESSAGE_NOTIFICATION_SETTINGS_CHANGED: "pubmax:message-notification-settings", MESSAGE_PUSH_RESTORED: "pubmax:message-push-restored" }));
vi.mock("@/lib/messageNotificationLifecycle", () => ({
  currentMessagePushToken: async () => account.subscription ?? device,
  messagePushDepartureRevision: () => account.revision,
  MESSAGE_PUSH_DEPARTURE: "pubmax:message-push-departure",
}));

import { useMessageThreadPresence as initialPresenceHook } from "@/components/messages/useMessageThreadPresence";
let usePresence = initialPresenceHook;
import { memoryMessageNotificationStore as store } from "@/lib/messageNotificationStore";
import { messageNotificationSessionFromToken } from "@/lib/messageNotificationSession";
import { encodeWebPushSubscription } from "@/lib/webPushSubscription";

const device = encodeWebPushSubscription({ endpoint: "https://web.push.apple.com/presence-hook", keys: { p256dh: "public_key_material", auth: "secret_auth_material" } })!;
const SESSION = "11111111-1111-4111-8111-111111111111";
function bearer(sessionId = SESSION, refresh = 0) { return `header.${btoa(JSON.stringify({ sub: "presence-owner", session_id: sessionId, refresh }))}.signature`; }

type Presence = { conversationId: string | null; activityId: number; revision: number };
let requests: { body: Presence; authorization: string; complete: () => Promise<void> }[];
let holdReservations = false;
let holdBodies = false;
let reservations: { complete: () => Promise<void> }[];
let root: Root;
let host: HTMLDivElement;

function Thread({ id }: { id: string }) { usePresence(id); return null; }
async function render(id: string) {
  await act(async () => { root.render(createElement(Thread, { id })); });
}

beforeEach(async () => {
  usePresence = initialPresenceHook;
  requests = [];
  account.bearer = bearer();
  account.credentials = null;
  account.subscription = null;
  account.revision = 0;
  account.owns = true;
  reservations = [];
  holdReservations = false;
  holdBodies = false;
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
  Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: { getRegistration: async () => ({ getNotifications: async () => [] }) } });
  await store.saveToken("presence-owner", device, SESSION, 1);
  vi.stubGlobal("fetch", vi.fn(async (_url: unknown, init: RequestInit) => {
    const parsed = JSON.parse(String(init.body));
    const sessionId = messageNotificationSessionFromToken(new Headers(init.headers).get("authorization")!.slice(7), "presence-owner")!;
    if (parsed.action === "presence-start") {
      const start = async () => Response.json({ activityId: await store.startPresence("presence-owner", device, sessionId) });
      if (holdBodies) {
        const response = await start();
        const body = await response.json();
        return { ok: true, json: () => new Promise(resolve => { reservations.push({ complete: async () => resolve(body) }); }) };
      }
      if (!holdReservations) return start();
      return new Promise<Response>(resolve => { reservations.push({ complete: async () => resolve(await start()) }); });
    }
    return new Promise<Response>(resolve => {
      const body = parsed as Presence;
      requests.push({ body, authorization: new Headers(init.headers).get("authorization")!, complete: async () => {
        const applied = await store.presence("presence-owner", device, body.conversationId, sessionId, body.activityId, body.revision);
        resolve(Response.json({ ok: true, applied }));
      } });
    });
  }));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  await store.release(device, Number.MAX_SAFE_INTEGER);
  host.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function deadlines() {
  vi.useFakeTimers();
  vi.spyOn(AbortSignal, "timeout").mockImplementation(ms => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(new DOMException("Expired", "TimeoutError")), ms);
    return controller.signal;
  });
}
function restored(userId = "presence-owner", sessionId = SESSION, revision = account.revision) {
  window.dispatchEvent(new CustomEvent("pubmax:message-push-restored", { detail: { userId, sessionId, token: device, departureRevision: revision } }));
}

describe("ordered thread presence requests", () => {
  it("bounds tray reads and refuses to close a timed-out tray", async () => {
    deadlines();
    let finish!: (value: Notification[]) => void;
    const close = vi.fn();
    const tray = new Promise<Notification[]>(resolve => { finish = resolve; });
    const getNotifications = vi.fn(() => tray);
    Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: { getRegistration: async () => ({ getNotifications }) } });
    await render("thread-a");
    await act(async () => requests[0]!.complete());
    await act(async () => vi.advanceTimersByTimeAsync(20_000));
    await act(async () => requests.at(-1)!.complete());
    expect(getNotifications).toHaveBeenCalledTimes(1);
    await act(async () => finish([{ close } as unknown as Notification]));
    expect(close).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTimeAsync(20_000));
    await act(async () => requests.at(-1)!.complete());
    expect(getNotifications).toHaveBeenCalledTimes(2);
    expect(close).toHaveBeenCalledTimes(1);
  });
  it("reserves for a different authenticated session and fences the old clear", async () => {
    deadlines();
    await render("thread-a");
    await act(async () => requests[0]!.complete());
    const otherSession = "22222222-2222-4222-8222-222222222222";
    await store.saveToken("presence-owner", device, otherSession, 2);
    account.bearer = bearer(otherSession);
    await act(async () => vi.advanceTimersByTimeAsync(20_000));
    expect(requests.map(request => request.body.conversationId)).toEqual(["thread-a", null, "thread-a"]);
    expect(vi.mocked(fetch).mock.calls.filter(([, init]) => JSON.parse(String(init?.body)).action === "presence-start")).toHaveLength(2);
    await act(async () => { await requests[2]!.complete(); await requests[1]!.complete(); });
    expect(await store.targets("presence-owner", "thread-a")).toEqual([]);
    expect(await store.presence("presence-owner", device, null, SESSION, requests[0]!.body.activityId, 100)).toBe(false);
    expect(await store.targets("presence-owner", "thread-a")).toEqual([]);
  });
  it("never revives an account whose ownership was lost", async () => {
    await render("thread-a");
    await act(async () => requests[0]!.complete());
    await act(async () => window.dispatchEvent(new Event("pubmax:message-push-departure")));
    account.owns = false;
    await act(async () => restored());
    expect(requests).toHaveLength(2);
  });
});
