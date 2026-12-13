// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Session } from "@supabase/supabase-js";
import AccountActivity from "@/components/auth/AccountActivity";
import { MAP_PIN_READY_CEILING_MS, MAP_PIN_REVEAL_EVENT } from "@/lib/mapPinRevealEvent";

const send = vi.hoisted(() => vi.fn());
vi.mock("@/lib/authedFetch", () => ({ authedActionFetch: send }));
vi.mock("next/navigation", () => ({ usePathname: () => "/map" }));

const session = { user: { id: "account-one" }, access_token: "test-token" } as Session;

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); sessionStorage.clear(); send.mockReset(); });

describe("account activity signal", () => {
  it("waits for map pins, ignores a background tab, and counts a return after thirty minutes", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-12T12:00:00Z"));
    window.history.replaceState(null, "", "/map");
    sessionStorage.setItem("pubmax-account-activity:account-one", JSON.stringify({ last: "invalid", away: null }));
    let visible = "visible";
    vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visible as DocumentVisibilityState);
    let idle: IdleRequestCallback | null = null;
    vi.stubGlobal("requestIdleCallback", (callback: IdleRequestCallback, options: IdleRequestOptions) => { expect(options.timeout).toBe(2_000); idle = callback; return 1; });
    vi.stubGlobal("cancelIdleCallback", () => undefined);
    send.mockResolvedValue(new Response(null, { status: 204 }));
    const node = document.createElement("div");
    const root = createRoot(node);
    await act(async () => root.render(<AccountActivity session={session} />));
    expect(idle).toBeNull();
    await act(async () => window.dispatchEvent(new CustomEvent(MAP_PIN_REVEAL_EVENT, { detail: { reason: "pins" } })));
    expect(idle).not.toBeNull();
    visible = "hidden";
    await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    await act(async () => { (idle as unknown as IdleRequestCallback)({ didTimeout: false, timeRemaining: () => 50 }); });
    expect(send).not.toHaveBeenCalled();
    visible = "visible";
    await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    await act(async () => { (idle as unknown as IdleRequestCallback)({ didTimeout: false, timeRemaining: () => 50 }); });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith("/api/identity/handle/current", expect.objectContaining({ referrerPolicy: "no-referrer" }), { requiresIdentity: true });
    visible = "hidden";
    await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    vi.setSystemTime(new Date("2026-12-12T12:31:00Z"));
    visible = "visible";
    await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    await act(async () => { (idle as unknown as IdleRequestCallback)({ didTimeout: false, timeRemaining: () => 50 }); });
    expect(send).toHaveBeenCalledTimes(2);
    vi.setSystemTime(new Date("2026-12-13T00:01:00Z"));
    await act(async () => window.dispatchEvent(new KeyboardEvent("keydown")));
    await act(async () => { (idle as unknown as IdleRequestCallback)({ didTimeout: false, timeRemaining: () => 50 }); });
    expect(send).toHaveBeenCalledTimes(3);
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  });
  it("falls back to a timer when idle callbacks are unavailable and sends after a map timeout", async () => {
    vi.useFakeTimers();
    window.history.replaceState(null, "", "/map");
    vi.stubGlobal("requestIdleCallback", undefined);
    send.mockResolvedValue(new Response(null, { status: 204 }));
    const root = createRoot(document.createElement("div"));
    await act(async () => root.render(<AccountActivity session={session} />));
    await act(async () => vi.advanceTimersByTime(MAP_PIN_READY_CEILING_MS - 1));
    expect(send).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTime(251));
    expect(send).toHaveBeenCalledTimes(1);
    await act(async () => root.unmount());
  });

  it("retries a rejected signal when a new session arrives without sending twice", async () => {
    vi.useFakeTimers();
    window.history.replaceState(null, "", "/map");
    vi.stubGlobal("requestIdleCallback", undefined);
    send.mockResolvedValueOnce(new Response(null, { status: 401 })).mockResolvedValueOnce(new Response(null, { status: 204 }));
    const root = createRoot(document.createElement("div"));
    await act(async () => root.render(<AccountActivity session={session} />));
    await act(async () => window.dispatchEvent(new CustomEvent(MAP_PIN_REVEAL_EVENT, { detail: { reason: "timeout" } })));
    await act(async () => vi.advanceTimersByTime(250));
    expect(send).toHaveBeenCalledTimes(1);
    expect(JSON.parse(sessionStorage.getItem("pubmax-account-activity:account-one") ?? "{}").last).toBeUndefined();
    await act(async () => window.dispatchEvent(new Event("pointerdown")));
    await act(async () => vi.advanceTimersByTime(250));
    expect(send).toHaveBeenCalledTimes(1);
    await act(async () => root.render(<AccountActivity session={{ ...session, access_token: "new-token" }} />));
    await act(async () => vi.advanceTimersByTime(250));
    expect(send).toHaveBeenCalledTimes(2);
    expect(JSON.parse(sessionStorage.getItem("pubmax-account-activity:account-one") ?? "{}").last).toBeGreaterThan(0);
    await act(async () => root.unmount());
  });

  it("keeps one request in flight across session refresh", async () => {
    vi.useFakeTimers();
    window.history.replaceState(null, "", "/map");
    vi.stubGlobal("requestIdleCallback", undefined);
    let finish: (response: Response) => void = () => undefined;
    send.mockImplementationOnce(() => new Promise<Response>((resolve) => { finish = resolve; }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    const root = createRoot(document.createElement("div"));
    await act(async () => root.render(<AccountActivity session={session} />));
    await act(async () => window.dispatchEvent(new CustomEvent(MAP_PIN_REVEAL_EVENT)));
    await act(async () => vi.advanceTimersByTime(250));
    await act(async () => root.render(<AccountActivity session={{ ...session, access_token: "refreshed" }} />));
    await act(async () => window.dispatchEvent(new Event("pointerdown")));
    await act(async () => vi.advanceTimersByTime(250));
    expect(send).toHaveBeenCalledTimes(1);
    await act(async () => finish(new Response(null, { status: 401 })));
    await act(async () => vi.advanceTimersByTime(250));
    expect(send).toHaveBeenCalledTimes(2);
    await act(async () => root.unmount());
  });

  it("cancels token lookup when the page becomes hidden", async () => {
    vi.useFakeTimers();
    window.history.replaceState(null, "", "/map");
    vi.stubGlobal("requestIdleCallback", undefined);
    let visible = "visible";
    vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visible as DocumentVisibilityState);
    send.mockImplementationOnce((_url, init: RequestInit) => new Promise((_resolve, reject) => {
      init.signal?.addEventListener("abort", () => reject(new Error("aborted")));
    }));
    const root = createRoot(document.createElement("div"));
    await act(async () => root.render(<AccountActivity session={session} />));
    await act(async () => window.dispatchEvent(new CustomEvent(MAP_PIN_REVEAL_EVENT)));
    await act(async () => vi.advanceTimersByTime(250));
    expect(send).toHaveBeenCalledTimes(1);
    const signal = send.mock.calls[0]?.[1]?.signal as AbortSignal;
    visible = "hidden";
    await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    expect(signal.aborted).toBe(true);
    expect(JSON.parse(sessionStorage.getItem("pubmax-account-activity:account-one") ?? "{}").last).toBe(0);
    await act(async () => root.unmount());
  });

});
