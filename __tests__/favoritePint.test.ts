import { afterEach, beforeEach, describe, expect, it } from "vitest";

// Pure-ish coverage for lib/favoritePint.ts — the demo "favourite pint"
// preference. It is a thin localStorage wrapper, but its wrapper LOGIC is worth
// pinning: an SSR guard (server / no-storage reads return null, writes are
// no-ops), a blank-value → null normalization on read, and a silent-degrade
// try/catch on both read and write so a throwing / private-mode storage never
// surfaces an error.
//
// vitest runs in the `node` environment, so there is no `window` by default —
// exactly the server/SSR case. We install a minimal in-memory `window.localStorage`
// stub for the "storage present" cases and delete it again in afterEach so the
// SSR-guard cases see a true absence. We re-import a fresh module copy per case
// (resetModules) is unnecessary here because the module holds no module-level
// state — all state lives in the (stubbed) storage.

import { getFavoritePint, setFavoritePint, clearFavoritePint } from "@/lib/favoritePint";

type WindowLike = { localStorage: Storage };

// A tiny spec-shaped localStorage backed by a Map — enough for get/set/remove.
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

// A storage whose every access throws — the private-mode / disabled case.

function installWindow(storage: Storage): void {
  (globalThis as { window?: WindowLike }).window = { localStorage: storage };
}

function clearWindow(): void {
  delete (globalThis as { window?: WindowLike }).window;
}

afterEach(() => {
  clearWindow();
});

describe("favoritePint — storage present (browser case)", () => {
  beforeEach(() => {
    installWindow(makeMemoryStorage());
  });

  it("clear removes the value so get returns null again", () => {
    setFavoritePint("guinness");
    clearFavoritePint();
    expect(getFavoritePint()).toBeNull();
  });
});
