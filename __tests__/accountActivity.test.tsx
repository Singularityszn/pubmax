// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Session } from "@supabase/supabase-js";
import AccountActivity from "@/components/auth/AccountActivity";
import { MAP_PIN_REVEAL_EVENT } from "@/lib/mapPinRevealEvent";

vi.mock("next/navigation", () => ({ usePathname: () => "/map" }));

const session = { user: { id: "account-one" }, access_token: "test-token" } as Session;

afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); sessionStorage.clear(); });

describe("account activity signal", () => {
  it("waits for map pins, ignores a background tab, and counts a return after thirty minutes", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-12T12:00:00Z"));
    window.history.replaceState(null, "", "/map");
    sessionStorage.setItem("pubmax-account-activity:account-one", JSON.stringify({ last: "invalid", away: null }));
    let visible = "visible";
    vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visible as DocumentVisibilityState);
    let idle: IdleRequestCallback | null = null;
    vi.stubGlobal("requestIdleCallback", (callback: IdleRequestCallback) => { idle = callback; return 1; });
    vi.stubGlobal("cancelIdleCallback", () => undefined);
    const send = vi.spyOn(window, "fetch").mockResolvedValue(new Response(null, { status: 204 }));
    const node = document.createElement("div");
    const root = createRoot(node);
    await act(async () => root.render(<AccountActivity session={session} />));
    expect(idle).toBeNull();
    await act(async () => window.dispatchEvent(new CustomEvent(MAP_PIN_REVEAL_EVENT, { detail: { reason: "timeout" } })));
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
    expect(send).toHaveBeenCalledWith("/api/identity/handle/current", expect.objectContaining({ referrerPolicy: "no-referrer" }));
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
});
