import { afterEach, describe, expect, it, vi } from "vitest";

import { authedActionJson } from "@/lib/authedFetch";
import { setProviderAuthState, setProviderIdentity } from "@/lib/authProviderRevision";
import { BEEN_HERE_LIST, subscribeBeenHere } from "@/lib/beenHere";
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

  it("keeps a signed-out toggle as a quiet no-op", async () => {
    installBlockedWindow();

    await expect(toggleSaveDurable("", "venue-1", "Want to Visit")).resolves.toBeNull();
    expect(getSaved()).toEqual([]);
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

  it.each(["saved", "already_saved"])("updates Saved only before notifying readers on %s", async (outcome) => {
    installWindow(makeMemoryStorage());
    const read = vi.fn(getSaved);
    const unsubscribe = subscribeSavedPubs(read);
    try {
      vi.mocked(authedActionJson).mockResolvedValueOnce({ response: new Response(), body: { outcome } });
      await expect(saveWantToVisit("ken", "venue-1")).resolves.toBe(outcome);
      expect(read).toHaveBeenCalledOnce();
      expect(read).toHaveReturnedWith([expect.objectContaining({ venueId: "venue-1", listType: "Want to Visit" })]);
    } finally {
      unsubscribe();
    }
  });

  it("publishes local writes without announcing committed account changes", async () => {
    installWindow(makeMemoryStorage());
    const observed: string[][] = [];
    const accountChanges = vi.fn();
    const unsubscribeAccount = subscribeBeenHere(accountChanges);
    const unsubscribe = subscribeSavedPubs(() => {
      observed.push(getSaved().filter((row) => row.listType === BEEN_HERE_LIST).map((row) => row.venueId));
    });
    try {
      await toggleSaveDurable("", "venue-1", BEEN_HERE_LIST);
      await toggleSaveDurable("", "venue-2", " Been here ");
      await toggleSaveDurable("", "venue-2", BEEN_HERE_LIST);
      await toggleSaveDurable("", "venue-3", "Want to Visit");
      await toggleSaveDurable("", "venue-1", BEEN_HERE_LIST, undefined, "pub", false);
      await toggleSaveDurable("", "venue-2", BEEN_HERE_LIST, undefined, "pub", false);

      expect(observed).toEqual([["venue-1"], ["venue-1", "venue-2"], ["venue-1", "venue-2"], ["venue-2"], []]);
      expect(accountChanges).not.toHaveBeenCalled();
    } finally {
      unsubscribe();
      unsubscribeAccount();
    }
    await toggleSaveDurable("", "venue-4", BEEN_HERE_LIST);
    expect(observed).toHaveLength(5);
  });

  it("round-trips a signed-out save through localStorage", async () => {
    installWindow(makeMemoryStorage());

    expect(getSaved()).toEqual([]);
    await expect(toggleSaveDurable("", "venue-1", "Want to Visit")).resolves.toBeNull();
    expect(getSaved()).toEqual([
      expect.objectContaining({ venueId: "venue-1", listType: "Want to Visit" }),
    ]);
  });

  it("still hands back the well-formed saves beside malformed rows, and writes nothing", () => {
    const storage = makeMemoryStorage();
    const raw = JSON.stringify([
      { venueId: "venue-1", listType: "Want to Visit", savedAt: "2026-10-01T20:00:00.000Z" },
      null,
      { venueId: "venue-2", savedAt: "2026-10-02T20:00:00.000Z" },
    ]);
    storage.setItem("pubmax:savedPubs:v1", raw);
    const setItem = vi.spyOn(storage, "setItem");
    installWindow(storage);

    expect(getSaved()).toEqual([
      { venueId: "venue-1", listType: "Want to Visit", savedAt: "2026-10-01T20:00:00.000Z" },
    ]);
    expect(setItem).not.toHaveBeenCalled();
    expect(storage.getItem("pubmax:savedPubs:v1")).toBe(raw);
  });
});
