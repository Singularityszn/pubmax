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
