import { afterEach, describe, expect, it, vi } from "vitest";

import {
  createProviderIdentityRevisionStore,
  resolveSupabaseAuthState,
  type ProviderAuthState,
} from "@/lib/authProviderRevision";

afterEach(() => {
  vi.useRealTimers();
});

describe("provider identity revision", () => {
  it("keeps an action invalid after an account changes and changes back", () => {
    const store = createProviderIdentityRevisionStore();
    store.set("supabase", "account-a");
    const action = store.captureAccount();
    store.set("supabase", "account-b");
    store.set("supabase", "account-a");
    expect(action.same()).toBe(false);
  });

  it("increments only when the provider identity changes", () => {
    const store = createProviderIdentityRevisionStore();

    expect(store.read()).toBe(0);
    expect(store.set("supabase", "supabase-actor-a")).toBe(1);
    expect(store.set("supabase", "supabase-actor-a")).toBe(1);
    expect(store.set("supabase", "supabase-actor-b")).toBe(2);
    expect(store.set("supabase", null)).toBe(3);
  });

  it("notifies subscribers after the provider identity changes", () => {
    const store = createProviderIdentityRevisionStore();
    const revisions: number[] = [];
    const unsubscribe = store.subscribe(() => revisions.push(store.read()));

    store.set("supabase", "supabase-actor-a");
    store.set("supabase", "supabase-actor-b");
    store.set("supabase", "supabase-actor-b");
    unsubscribe();
    store.set("supabase", null);

    expect(revisions).toEqual([1, 2]);
  });

  it("aborts the old provider revision signal and rotates to a live signal", () => {
    const store = createProviderIdentityRevisionStore();
    const before = store.signal();
    const callbackOrder: string[] = [];
    const signalsAtNotification: AbortSignal[] = [];
    before.addEventListener("abort", () => callbackOrder.push("abort"), {
      once: true,
    });
    store.subscribe(() => {
      callbackOrder.push("notify");
      signalsAtNotification.push(store.signal());
      expect(before.aborted).toBe(true);
      expect(store.signal().aborted).toBe(false);
    });
    expect(before.aborted).toBe(false);

    store.set("supabase", "supabase-actor-a");

    const after = store.signal();
    expect(callbackOrder).toEqual(["abort", "notify"]);
    expect(signalsAtNotification).toEqual([after]);
    expect(before.aborted).toBe(true);
    expect(before.reason).toMatchObject({ name: "AbortError" });
    expect(after).not.toBe(before);
    expect(after.aborted).toBe(false);

    store.set("supabase", "supabase-actor-a");
    expect(store.signal()).toBe(after);
  });

  it("rotates the account binding for the first and later account changes", () => {
    const store = createProviderIdentityRevisionStore();
    const initialSignal = store.accountSignal();

    expect(store.accountRevision()).toBe(0);
    store.set("supabase", "supabase-actor-a");
    expect(initialSignal.aborted).toBe(true);
    expect(store.accountRevision()).toBe(1);

    const accountASignal = store.accountSignal();

    store.set("supabase", "supabase-actor-b");

    expect(accountASignal.aborted).toBe(true);
    expect(store.accountRevision()).toBe(2);
    expect(store.accountSignal().aborted).toBe(false);
  });

  it.each([
    ["unresolved settling to A", [["auth", "authenticated"], ["id", "a"]], false],
    ["unresolved settling to signed out", [["auth", "signed-out"]], false],
    ["unavailable settling to A", [["auth", "unavailable"], ["auth", "authenticated"], ["id", "a"]], false],
    ["A rechecking and settling to A again", [["auth", "authenticated"], ["id", "a"], ["auth", "unresolved"], ["auth", "authenticated"]], false],
    ["A to B", [["auth", "authenticated"], ["id", "a"], ["id", "b"]], true],
    ["A to signed out", [["auth", "authenticated"], ["id", "a"], ["auth", "signed-out"], ["id", null]], true],
    ["signed out to A", [["auth", "signed-out"], ["auth", "authenticated"], ["id", "a"]], true],
    ["A to unresolved to B", [["auth", "authenticated"], ["id", "a"], ["auth", "unresolved"], ["id", null], ["auth", "authenticated"], ["id", "b"]], true],
  ] as const)("aborts the answered account binding only on a real change: %s", (_name, steps, aborted) => {
    const store = createProviderIdentityRevisionStore();
    const started = store.answeredAccountSignal();
    for (const [kind, value] of steps) {
      if (kind === "auth") store.setAuthState("supabase", value as ProviderAuthState);
      else store.set("supabase", value);
    }
    expect(started.aborted).toBe(aborted);
    expect(store.answeredAccountSignal().aborted).toBe(false);
  });

  it("publishes provider authentication readiness without exposing provider identity", () => {
    const store = createProviderIdentityRevisionStore();

    expect(store.authState("supabase")).toBe("unresolved");
    expect(store.setAuthState("supabase", "signed-out")).toBe(1);
    expect(store.authState("supabase")).toBe("signed-out");
    expect(store.setAuthState("supabase", "authenticated")).toBe(2);
    expect(store.authState("supabase")).toBe("authenticated");
  });

  it("checks session ownership without publishing an identity", () => {
    const store = createProviderIdentityRevisionStore();
    expect(store.ownsSession("supabase", null)).toBe(false);
    expect(store.ownsSession("supabase", "account-a")).toBe(false);
    store.set("supabase", "account-b");
    expect(store.ownsSession("supabase", "account-a")).toBe(false);
    expect(store.ownsSession("supabase", "account-b")).toBe(true);
    store.set("supabase", null);
    expect(store.ownsSession("supabase", "account-b")).toBe(false);
  });

  it("does not publish an auth answer for a null INITIAL_SESSION event", () => {
    expect(resolveSupabaseAuthState("initial-session", false, null)).toBeNull();
  });

  it("settles signed-out after bootstrap proves no account exists", () => {
    expect(resolveSupabaseAuthState("bootstrap", false, null)).toBe("signed-out");
  });

  it("keeps a timed-out auth read unavailable instead of claiming signed out", () => {
    expect(resolveSupabaseAuthState("timeout", false, null)).toBe("unavailable");
  });

  it("does not let a bootstrap timeout replace an authenticated session", () => {
    vi.useFakeTimers();
    let state: ProviderAuthState = "unresolved";
    let currentUserId: string | null = null;

    const timeout = setTimeout(() => {
      const next = resolveSupabaseAuthState("timeout", currentUserId !== null, currentUserId);
      if (next) state = next;
    }, 20_000);

    const sessionEvent = resolveSupabaseAuthState("auth-event", true, "supabase-user-a");
    currentUserId = "supabase-user-a";
    if (sessionEvent) state = sessionEvent;
    vi.advanceTimersByTime(20_000);

    expect(state).toBe("authenticated");
    clearTimeout(timeout);
  });
});
