// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const haptic = vi.hoisted(() => vi.fn());
vi.mock("@/lib/nativeHaptics", () => ({ haptic }));

import PintDropMessage from "@/components/map/PintDropMessage";
import { receiptShareFromSavedDrop } from "@/lib/pintReceipt";
import { setProviderIdentity } from "@/lib/authProviderRevision";

const receipt = receiptShareFromSavedDrop({
  id: "drop-1",
  status: "visible",
  visibility: "public",
  priceGbp: 4.7,
  drink: "Guinness",
  createdAt: "2026-11-10T21:14:00.000Z",
}, "The Sir Christopher Hatton");

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean })
    .IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  setProviderIdentity("supabase", "receipt-account-a");
  haptic.mockReset();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
});

describe("Pint Drop receipt confirmation", () => {

  it.each([true, false])("withholds the receipt and cue without completed-save metadata (ok: %s)", async (ok) => {
    await act(async () => root.render(createElement(PintDropMessage, {
      msg: { ok, text: ok ? "Saving your Pint Drop…" : "Couldn't save that. Try again.", receipt, links: [{ href: "/social", label: "Open Social" }] },
    })));
    await act(async () => { await vi.runOnlyPendingTimersAsync(); });

    expect(container.querySelector(".pintReceipt--stub")).toBeNull();
    expect(haptic).not.toHaveBeenCalled();
  });
});
