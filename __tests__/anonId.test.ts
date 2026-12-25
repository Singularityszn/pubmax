import { afterEach, describe, expect, it, vi } from "vitest";

import { getAnonId } from "@/lib/anonId";

const STORAGE_KEY = "pubmax:anonId:v1";

function makeMemoryStorage(initial?: Record<string, string>): Storage {
  const values = new Map(Object.entries(initial ?? {}));
  return {
    get length() {
      return values.size;
    },
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    key: (index) => [...values.keys()][index] ?? null,
    removeItem: (key) => void values.delete(key),
    setItem: (key, value) => void values.set(key, String(value)),
  };
}

function installWindow(storage: Storage): void {
  (globalThis as { window?: { localStorage: Storage } }).window = {
    localStorage: storage,
  };
}

afterEach(() => {
  delete (globalThis as { window?: unknown }).window;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("getAnonId", () => {
  it("reuses the device id already persisted in local storage", () => {
    const storage = makeMemoryStorage({ [STORAGE_KEY]: "existing-device" });
    const setItem = vi.spyOn(storage, "setItem");
    installWindow(storage);

    expect(getAnonId()).toBe("existing-device");
    expect(setItem).not.toHaveBeenCalled();
  });

  it("mints with randomUUID once and persists the id for later calls", () => {
    const storage = makeMemoryStorage();
    installWindow(storage);
    const randomUUID = vi.fn(() => "new-device-id");
    vi.stubGlobal("crypto", { randomUUID });

    expect(getAnonId()).toBe("new-device-id");
    expect(getAnonId()).toBe("new-device-id");
    expect(storage.getItem(STORAGE_KEY)).toBe("new-device-id");
    expect(randomUUID).toHaveBeenCalledOnce();
  });
});
