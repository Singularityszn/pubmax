// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const nativeState = vi.hoisted(() => ({ isNative: false }));

vi.mock("@/lib/nativePlatform", () => ({
  isNativeApp: () => nativeState.isNative,
}));

import ClientErrorReporter from "@/components/ClientErrorReporter";
import { reportMapDataRevisionSkew } from "@/lib/mapDataRevision";

// GAP 16, the browser half. What matters is that a thrown error reaches the
// endpoint redacted, that one bug does not become a flood, and that the
// reporter itself can never be the thing that throws.

let sendBeacon: ReturnType<typeof vi.fn>;
let container: HTMLDivElement;
let root: Root;

function sentPayloads(): Record<string, unknown>[] {
  return sendBeacon.mock.calls.map(([, blob]) => JSON.parse((blob as { __text: string }).__text));
}

beforeEach(() => {
  nativeState.isNative = false;
  sendBeacon = vi.fn().mockReturnValue(true);
  Object.defineProperty(navigator, "sendBeacon", { configurable: true, value: sendBeacon });
  // jsdom's Blob does not expose its bytes synchronously; the double keeps the
  // payload readable without turning every assertion into a promise.
  vi.stubGlobal(
    "Blob",
    class {
      __text: string;
      constructor(parts: string[]) {
        this.__text = parts.join("");
      }
    },
  );
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(createElement(ClientErrorReporter));
  });
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("ClientErrorReporter", () => {
  it("reports a map pack revision skew, which throws nothing on its own", () => {
    window.history.replaceState({}, "", "/map");

    act(() => {
      reportMapDataRevisionSkew({
        asset: "manifest",
        outcome: "adopted",
        expected: "target-sha",
        served: "previous-sha",
      });
    });

    expect(sentPayloads()).toEqual([
      {
        kind: "error",
        name: "MapDataRevisionSkew",
        message: "map manifest revision skew: expected target-sha, served previous-sha, adopted",
        path: "/map",
        shell: "web",
      },
    ]);
  });
});
