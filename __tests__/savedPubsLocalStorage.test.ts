import { afterEach, describe, expect, it, vi } from "vitest";

import { authedActionJson } from "@/lib/authedFetch";
import { setProviderAuthState, setProviderIdentity } from "@/lib/authProviderRevision";
import { bindDeviceAccountOwner } from "@/lib/deviceAccountIdentity";
import {
  canonicalizeStoredSaved,
  getSaved,
  saveWantToVisit,
  subscribeSavedPubs,
  toggleSaveDurable,
} from "@/lib/savedPubs";

vi.mock("@/lib/authedFetch", () => ({ authedActionJson: vi.fn() }));

// `window.localStorage` is a property getter. Chrome throws SecurityError on
// the read itself when site data is blocked ("Block all cookies", or a
// sandboxed frame without allow-same-origin). PubMap calls getSaved() from a
// useState initializer, so a throw here takes the map down during render.

type WindowLike = { localStorage?: Storage };

function makeMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    key: (i: number) => [...map.keys()][i] ?? null,
    removeItem: (k: string) => void map.delete(k),
    setItem: (k: string, v: string) => void map.set(k, String(v)),
  };
}

function installWindow(storage: Storage, sessionStorage = makeMemoryStorage()): void {
  (globalThis as { window?: WindowLike }).window = Object.assign(new EventTarget(), { localStorage: storage, sessionStorage });
}

function installBlockedWindow(): void {
  const refuse = (): never => {
    throw new DOMException("site data is blocked", "SecurityError");
  };
  const blocked = {};
  Object.defineProperty(blocked, "localStorage", { configurable: true, get: refuse });
  (globalThis as { window?: unknown }).window = blocked;
}

function clearWindow(): void {
  delete (globalThis as { window?: WindowLike }).window;
}

afterEach(() => {
  clearWindow();
});

describe("saved pubs when the browser refuses site data", () => {
  it("returns an empty list instead of throwing out of render", () => {
    installBlockedWindow();

    expect(() => getSaved()).not.toThrow();
    expect(getSaved()).toEqual([]);
    expect(canonicalizeStoredSaved((venueId) => venueId)).toEqual([]);
  });
});

describe("saved pubs when storage is available", () => {
  it("keeps the new owner's bookmark when the old tab has no session stamp", async () => {
    const local = makeMemoryStorage();
    installWindow(local);
    bindDeviceAccountOwner("bob", local);
    await toggleSaveDurable("", "venue-1", "Want to Visit", "Bob's note");
    setProviderAuthState("supabase", "authenticated");
    setProviderIdentity("supabase", "alice");
    try {
      await toggleSaveDurable("alice", "venue-1", "Want to Visit", undefined, "pub", false);
      expect(getSaved()).toEqual([expect.objectContaining({ venueId: "venue-1", note: "Bob's note" })]);
    } finally {
      setProviderIdentity("supabase", null);
      setProviderAuthState("supabase", "unresolved");
    }
  });

  it.each(["before", "during"])("ignores a shortcut when another tab changes account %s the save", async (when) => {
    const local = makeMemoryStorage();
    const tab = makeMemoryStorage();
    installWindow(local, tab);
    bindDeviceAccountOwner("alice", local, tab);
    const switchAccount = () => bindDeviceAccountOwner("bob", local, makeMemoryStorage());
    const request = vi.mocked(authedActionJson).mockReset().mockResolvedValue({ response: new Response(), body: { outcome: "saved" } });
    const changed = vi.fn();
    const unsubscribe = subscribeSavedPubs(changed);
    try {
      if (when === "before") switchAccount();
      const result = saveWantToVisit("alice", "venue-1");
      if (when === "during") switchAccount();
      await expect(result).resolves.toBeNull();
      expect(request).toHaveBeenCalledTimes(when === "before" ? 0 : 1);
      expect(getSaved()).toEqual([]);
      expect(changed).not.toHaveBeenCalled();
    } finally {
      request.mockReset();
      unsubscribe();
    }
  });

  it("round-trips a signed-out save through localStorage", async () => {
    installWindow(makeMemoryStorage());

    expect(getSaved()).toEqual([]);
    await expect(toggleSaveDurable("", "venue-1", "Want to Visit")).resolves.toBeNull();
    expect(getSaved()).toEqual([
      expect.objectContaining({ venueId: "venue-1", listType: "Want to Visit" }),
    ]);
  });
});
