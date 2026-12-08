// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const haptic = vi.hoisted(() => vi.fn());
vi.mock("@/lib/nativeHaptics", () => ({ haptic }));

import PintDropMessage from "@/components/map/PintDropMessage";
import { receiptShareFromSavedDrop } from "@/lib/pintReceipt";
import type { DropMsg } from "@/components/map/usePintDrops";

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
  const success = (share: typeof receipt): DropMsg => ({
    ok: true,
    text: "Your Pint Drop is saved.",
    receipt: share,
  });

  it("fires the kept haptic when the shareable receipt starts its Stamp", async () => {
    if (!receipt) throw new Error("receipt fixture did not build");
    await act(async () => root.render(createElement(PintDropMessage, { msg: success(receipt) })));

    expect(container.querySelector(".pintReceipt--stub")).not.toBeNull();
    expect(haptic).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(419); });
    expect(haptic).not.toHaveBeenCalled();

    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(haptic).toHaveBeenCalledExactlyOnceWith("contribution-kept");
  });

  it("clears the pending haptic when the receipt closes before its Stamp", async () => {
    if (!receipt) throw new Error("receipt fixture did not build");
    await act(async () => root.render(createElement(PintDropMessage, { msg: success(receipt) })));
    await act(async () => { await vi.advanceTimersByTimeAsync(419); });
    await act(async () => root.unmount());
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });

    expect(haptic).not.toHaveBeenCalled();
  });

  it("fires immediately when a successful drop has no shareable receipt", async () => {
    await act(async () => root.render(createElement(PintDropMessage, {
      msg: { ok: true, text: "Cheers. Your Pint Drop is live.", links: [{ href: "/social", label: "Open Social" }] },
    })));

    expect(haptic).toHaveBeenCalledExactlyOnceWith("contribution-kept");
  });

  it("does not treat a report confirmation as a kept contribution", async () => {
    await act(async () => root.render(createElement(PintDropMessage, {
      msg: { ok: true, text: "Report received. That Pint Drop is hidden." },
    })));

    expect(haptic).not.toHaveBeenCalled();
  });
});
