// @vitest-environment jsdom

import { act, createElement, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const haptic = vi.hoisted(() => vi.fn());
vi.mock("@/lib/nativeHaptics", () => ({ haptic }));

import PintDropMessage from "@/components/map/PintDropMessage";
import { receiptShareFromSavedDrop } from "@/lib/pintReceipt";
import type { DropMsg } from "@/components/map/usePintDrops";
import { readProviderAccountRevision, setProviderIdentity } from "@/lib/authProviderRevision";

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
  const success = (share: typeof receipt): DropMsg => ({
    ok: true,
    saved: { requestId: "request-1" },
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
      msg: { ok: true, saved: { requestId: "request-1" }, text: "Cheers. Your Pint Drop is live." },
    })));

    expect(haptic).toHaveBeenCalledExactlyOnceWith("contribution-kept");
  });

  it("does not treat a report confirmation as a kept contribution", async () => {
    await act(async () => root.render(createElement(PintDropMessage, {
      msg: { ok: true, text: "Report received. That Pint Drop is hidden.", links: [{ href: "/social", label: "Open Social" }] },
    })));

    expect(haptic).not.toHaveBeenCalled();
  });

  it.each([true, false])("withholds the receipt and cue without completed-save metadata (ok: %s)", async (ok) => {
    await act(async () => root.render(createElement(PintDropMessage, {
      msg: { ok, text: ok ? "Saving your Pint Drop…" : "Could not save that drop.", receipt, links: [{ href: "/social", label: "Open Social" }] },
    })));
    await act(async () => { await vi.runOnlyPendingTimersAsync(); });

    expect(container.querySelector(".pintReceipt--stub")).toBeNull();
    expect(haptic).not.toHaveBeenCalled();
  });

  it.each([true, false])("announces one completed save across rerenders, Strict Mode and remounts (receipt: %s)", async (shareable) => {
    const msg = success(shareable ? receipt : null);
    await act(async () => root.render(createElement(StrictMode, null, createElement(PintDropMessage, { msg }))));
    await act(async () => { await vi.advanceTimersByTimeAsync(420); });
    expect(haptic).toHaveBeenCalledExactlyOnceWith("contribution-kept");

    await act(async () => root.render(createElement(StrictMode, null, createElement(PintDropMessage, {
      msg: { ...msg, receipt: msg.receipt ? { ...msg.receipt } : null, links: [{ href: "/social", label: "Open Social" }] },
    }))));
    await act(async () => root.render(null));
    await act(async () => root.render(createElement(PintDropMessage, { msg })));
    await act(async () => { await vi.advanceTimersByTimeAsync(420); });
    expect(haptic).toHaveBeenCalledTimes(1);
  });

  it("announces once when both message surfaces show the same saved drop", async () => {
    const msg = success(receipt);
    await act(async () => root.render(["composer", "pints"].map((key) => createElement(PintDropMessage, { key, msg }))));
    await act(async () => { await vi.advanceTimersByTimeAsync(420); });
    expect(haptic).toHaveBeenCalledExactlyOnceWith("contribution-kept");
  });

  it("cancels the stamp cue when the account changes before the timer fires", async () => {
    const msg = { ...success(receipt), accountRevision: readProviderAccountRevision() };
    await act(async () => root.render(createElement(PintDropMessage, { msg })));
    await act(async () => { await vi.advanceTimersByTimeAsync(419); });
    setProviderIdentity("supabase", "receipt-account-b");
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    await act(async () => root.render(createElement(PintDropMessage, { msg: { ...msg, receipt: receipt ? { ...receipt } : null } })));
    await act(async () => { await vi.advanceTimersByTimeAsync(420); });
    expect(haptic).not.toHaveBeenCalled();
  });
});
