import { isValidElement, type ReactElement, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import SharePage from "@/app/share/page";
import ShareToWanted from "@/app/share/ShareToWanted";
import {
  clearSharedPaste,
  readSharedPaste,
  SHARED_PASTE_MAX_AGE_MS,
  stashSharedPaste,
} from "@/lib/nativeShareTarget";

// The share target (PlanAstra 8.4, "Wanted from a share"): a link or a name
// another app shares into PUBMAXX opens the Wanted paste flow pre-filled. The
// shared URL is text. It is never fetched, by the page or by anything else.

afterEach(() => vi.unstubAllGlobals());

function findElement(node: ReactNode, type: unknown): ReactElement<Record<string, unknown>> | null {
  if (Array.isArray(node)) {
    for (const child of node) {
      const hit = findElement(child, type);
      if (hit) return hit;
    }
    return null;
  }
  if (!isValidElement(node)) return null;
  const element = node as ReactElement<Record<string, unknown>>;
  if (element.type === type) return element;
  return findElement(element.props.children as ReactNode, type);
}

function memoryStorage(): Storage {
  const values = new Map<string, string>();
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

describe("the share page", () => {
  it("pre-fills the Wanted paste flow and never calls fetch on the shared URL", async () => {
    const fetchSpy = vi.fn(async () => new Response("{}"));
    vi.stubGlobal("fetch", fetchSpy);

    const page = await SharePage({
      searchParams: Promise.resolve({
        title: "Instagram",
        text: "The Seven Stars",
        url: "https://www.instagram.com/p/abc",
      }),
    });

    const target = findElement(page, ShareToWanted);
    expect(target?.props.sharedPaste).toBe("The Seven Stars https://www.instagram.com/p/abc");
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("keeping the share on the device", () => {
  it("keeps the paste for a week, then lets it go", () => {
    const storage = memoryStorage();
    stashSharedPaste(storage, "The Lamb", 1_000);
    expect(readSharedPaste(storage, 2_000)).toBe("The Lamb");
    expect(readSharedPaste(storage, 1_000 + SHARED_PASTE_MAX_AGE_MS + 1)).toBe("");
    stashSharedPaste(storage, "The Lamb", 1_000);
    clearSharedPaste(storage);
    expect(readSharedPaste(storage, 2_000)).toBe("");
  });
});
