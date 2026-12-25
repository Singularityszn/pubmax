// @vitest-environment jsdom

import { act, createElement, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/components/auth/authContext", () => ({
  useAuth: () => ({
    user: null, session: null, loading: false, configured: false,
    handle: null, identityResolved: true, getCurrentUserId: () => null,
  }),
}));
vi.mock("@/lib/authedFetch", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/authedFetch")>()),
  authedActionFetch: vi.fn(),
}));

import { authedActionFetch } from "@/lib/authedFetch";
import { usePintDrops, type DropWithPhotos, type PintDropsState } from "@/components/map/usePintDrops";
import { venuePriceFallbackPending } from "@/lib/venuePriceLane";

let root: Root;
let container: HTMLDivElement;
let drops: PintDropsState;

function pricedDrop(id: string): DropWithPhotos {
  return {
    id, venueId: "A", handle: "alice", drink: "Beer", measure: "pint",
    priceGbp: 4.7, passedDownNote: "", era: "", provenance: "contributor",
    status: "visible", visibility: "public", createdAt: new Date().toISOString(),
    authorityKey: "alice", pintPhotoUrl: null, venuePhotoUrl: null,
  };
}

function SelectedPub({ venueId }: { venueId: string }) {
  const currentDrops = usePintDrops();
  const refreshVenueDrops = currentDrops.refreshVenueDrops;
  useEffect(() => { drops = currentDrops; }, [currentDrops]);
  useEffect(() => refreshVenueDrops(venueId), [venueId, refreshVenueDrops]);
  const rows = currentDrops.dropsByVenueId.get(venueId) ?? [];
  const contributorPrice = rows[0]?.priceGbp;
  const lane = contributorPrice != null
    ? { lane: "contributor" as const, contributorPrice }
    : { lane: "estimate" as const, estimate: { priceGbp: 6.5, computedAt: "2026-10-06", basis: "regional_baseline:camden", sampleSize: 8 } };
  return createElement("p", null,
    venuePriceFallbackPending(lane, "ready", currentDrops.venueDropStatus.get(venueId) ?? "idle")
      ? "Checking pub prices" : lane.lane === "contributor" ? `£${lane.contributorPrice.toFixed(2)}` : "est. £6.50",
  );
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
  sessionStorage.clear();
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ drops: [] }) }));
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("a reopened pub's pending price read", () => {
  it("asks for the city's drops again before it reports a failed first read", async () => {
    let cityReads = 0;
    vi.mocked(fetch).mockImplementation(async (input) => String(input).includes("city=") && ++cityReads === 1
      ? { ok: false } as Response
      : { ok: true, json: async () => ({ drops: [] }) } as Response);
    await act(async () => root.render(createElement(SelectedPub, { venueId: "A" })));
    expect(cityReads).toBe(2);
    expect(drops.cityDropStatus).toBe("ready");
  });

  it("reports a failed city read and retries without losing a verified pub read", async () => {
    const held = pricedDrop("held");
    let cityAvailable = false;
    vi.mocked(fetch).mockImplementation(async (input) => String(input).includes("venueId=A")
      ? { ok: true, json: async () => ({ drops: [held] }) } as Response
      : cityAvailable
        ? { ok: true, json: async () => ({ drops: [] }) } as Response
        : { ok: false } as Response);
    await act(async () => root.render(createElement(SelectedPub, { venueId: "A" })));
    expect(drops.cityDropStatus).toBe("unavailable");
    expect(drops.dropsByVenueId.get("A")).toEqual([held]);
    cityAvailable = true;
    vi.mocked(fetch).mockClear();
    await act(async () => { drops.retryCityDrops(); });
    expect(vi.mocked(fetch).mock.calls.map(([url]) => String(url))).toEqual(["/api/pint-drops?city=london"]);
    expect(drops.cityDropStatus).toBe("ready");
    expect(drops.dropsByVenueId.get("A")).toEqual([held]);
  });

  it.each(["ready", "unavailable", "cancelled"] as const)("withholds the estimate during a reopened read (%s)", async (previous) => {
    await act(async () => root.render(createElement(SelectedPub, { venueId: "A" })));
    expect(container.textContent).toBe("est. £6.50");
    if (previous === "unavailable") {
      vi.mocked(fetch).mockRejectedValueOnce(new Error("offline"));
      await act(async () => { drops.refreshVenueDrops("A"); });
    }
    await act(async () => root.render(createElement(SelectedPub, { venueId: "B" })));
    let answer!: (value: Response) => void;
    vi.mocked(fetch).mockImplementationOnce(() => new Promise<Response>((resolve) => { answer = resolve; }));
    await act(async () => root.render(createElement(SelectedPub, { venueId: "A" })));
    expect(container.textContent).toBe("Checking pub prices");
    if (previous === "cancelled") {
      await act(async () => root.render(createElement(SelectedPub, { venueId: "B" })));
      expect(drops.venueDropStatus.get("A")).toBe("unavailable");
      expect(drops.venueDropStatus.get("B")).toBe("ready");
    }
    const row = pricedDrop("new-price");
    await act(async () => answer({ ok: true, json: async () => ({ drops: [row] }) } as Response));
    expect(drops.dropsByVenueId.get("A")).toEqual(previous === "cancelled" ? [] : [row]);
    if (previous !== "cancelled") expect(container.textContent).toBe("£4.70");
  });

  it("settles a hung venue read without accepting a late answer", async () => {
    vi.useFakeTimers();
    await act(async () => root.render(createElement(SelectedPub, { venueId: "A" })));
    let answer!: (value: Response) => void;
    let signal: AbortSignal | undefined;
    vi.mocked(fetch).mockImplementationOnce((_input, init) => {
      signal = init?.signal ?? undefined;
      return new Promise<Response>((resolve) => { answer = resolve; });
    });
    await act(async () => { drops.refreshVenueDrops("A"); });
    expect(container.textContent).toBe("Checking pub prices");
    await act(async () => { await vi.advanceTimersByTimeAsync(8_000); });
    expect(drops.venueDropStatus.get("A")).toBe("unavailable");
    expect(signal?.aborted).toBe(true);
    expect(container.textContent).toBe("est. £6.50");
    await act(async () => answer({ ok: true, json: async () => ({ drops: [pricedDrop("late")] }) } as Response));
    expect(drops.venueDropStatus.get("A")).toBe("unavailable");
    expect(drops.dropsByVenueId.get("A")).toEqual([]);
  });

  it("keeps an observed price when its refresh times out", async () => {
    vi.useFakeTimers();
    const row = pricedDrop("held-price");
    vi.mocked(fetch).mockImplementation(async (input) => ({
      ok: true, json: async () => ({ drops: String(input).includes("venueId=A") ? [row] : [] }),
    } as Response));
    await act(async () => root.render(createElement(SelectedPub, { venueId: "A" })));
    vi.mocked(fetch).mockImplementationOnce(() => new Promise<Response>(() => {}));
    await act(async () => { drops.refreshVenueDrops("A"); });
    await act(async () => { await vi.advanceTimersByTimeAsync(8_000); });
    expect(drops.venueDropStatus.get("A")).toBe("unavailable");
    expect(drops.dropsByVenueId.get("A")).toEqual([row]);
    expect(container.textContent).toBe("£4.70");
  });

  it("settles a cancelled read without accepting a late answer", async () => {
    vi.useFakeTimers();
    await act(async () => root.render(createElement(SelectedPub, { venueId: "A" })));
    let signal: AbortSignal | undefined;
    let answer!: (value: Response) => void;
    vi.mocked(fetch).mockImplementationOnce((_input, init) => {
      signal = init?.signal ?? undefined;
      return new Promise<Response>((resolve) => { answer = resolve; });
    });
    let cancel!: () => void;
    await act(async () => { cancel = drops.refreshVenueDrops("A"); });
    await act(async () => { cancel(); });
    expect(signal?.aborted).toBe(true);
    expect(drops.venueDropStatus.get("A")).toBe("unavailable");
    expect(container.textContent).toBe("est. £6.50");
    await act(async () => answer({ ok: true, json: async () => ({ drops: [pricedDrop("late")] }) } as Response));
    await act(async () => { await vi.advanceTimersByTimeAsync(8_000); });
    expect(drops.venueDropStatus.get("A")).toBe("unavailable");
    expect(drops.dropsByVenueId.get("A")).toEqual([]);
  });

  it("does not let an older timeout or cancellation settle a newer read", async () => {
    vi.useFakeTimers();
    await act(async () => root.render(createElement(SelectedPub, { venueId: "A" })));
    vi.mocked(fetch).mockImplementationOnce(() => new Promise<Response>(() => {}));
    let cancelOld!: () => void;
    await act(async () => { cancelOld = drops.refreshVenueDrops("A"); });
    await act(async () => { await vi.advanceTimersByTimeAsync(4_000); });
    let answer!: (value: Response) => void;
    vi.mocked(fetch).mockImplementationOnce(() => new Promise<Response>((resolve) => { answer = resolve; }));
    let cancelNew!: () => void;
    await act(async () => { cancelNew = drops.refreshVenueDrops("A"); });
    await act(async () => { await vi.advanceTimersByTimeAsync(4_000); });
    await act(async () => { cancelOld(); });
    expect(drops.venueDropStatus.get("A")).toBe("idle");
    expect(container.textContent).toBe("Checking pub prices");
    const row = pricedDrop("newer-price");
    await act(async () => answer({ ok: true, json: async () => ({ drops: [row] }) } as Response));
    await act(async () => { cancelNew(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(8_000); });
    expect(drops.venueDropStatus.get("A")).toBe("ready");
    expect(drops.dropsByVenueId.get("A")).toEqual([row]);
    expect(container.textContent).toBe("£4.70");
  });

  it("keeps a pub's own read when the capped city list leaves its rows out", async () => {
    const held = pricedDrop("older-than-city-window");
    const newer = { ...pricedDrop("newer-city-row"), createdAt: new Date(Date.now() + 1_000).toISOString() };
    vi.mocked(fetch).mockImplementation(async (input) => ({
      ok: true, json: async () => ({ drops: String(input).includes("venueId=A") ? [held] : [] }),
    } as Response));
    await act(async () => root.render(createElement(SelectedPub, { venueId: "A" })));
    expect(container.textContent).toBe("£4.70");
    await act(async () => { drops.refreshAllDrops(); });
    expect(drops.venueDropStatus.get("A")).toBe("ready");
    expect(drops.dropsByVenueId.get("A")).toEqual([held]);
    expect(container.textContent).toBe("£4.70");
    vi.mocked(fetch).mockResolvedValueOnce({ ok: true, json: async () => ({ drops: [newer] }) } as Response);
    await act(async () => { drops.refreshAllDrops(); });
    expect(drops.dropsByVenueId.get("A")).toEqual([newer, held]);
  });

  it.each(["succeeds", "fails"] as const)("keeps a reported drop hidden through refreshes while its report %s", async (outcome) => {
    const reported = pricedDrop("reported-row");
    vi.mocked(fetch).mockImplementation(async (input) => ({
      ok: true, json: async () => ({ drops: String(input).includes("venueId=A") ? [reported] : [] }),
    } as Response));
    await act(async () => root.render(createElement(SelectedPub, { venueId: "A" })));
    expect(container.textContent).toBe("£4.70");
    let answer!: (value: Response) => void;
    vi.mocked(authedActionFetch).mockImplementationOnce(() => new Promise<Response>((resolve) => { answer = resolve; }));
    let report!: Promise<void>;
    await act(async () => { report = drops.reportDrop("A", reported.id); });
    expect(container.textContent).toBe("est. £6.50");
    await act(async () => { drops.refreshAllDrops(); });
    expect(container.textContent).toBe("est. £6.50");
    await act(async () => {
      answer({ ok: outcome === "succeeds", status: outcome === "succeeds" ? 200 : 500, json: async () => ({}) } as Response);
      await report;
    });
    if (outcome === "fails") {
      expect(drops.dropsByVenueId.get("A")).toEqual([reported]);
      expect(container.textContent).toBe("£4.70");
      return;
    }
    expect(drops.dropsByVenueId.get("A")).toEqual([]);
    vi.mocked(fetch).mockResolvedValueOnce({ ok: true, json: async () => ({ drops: [reported] }) } as Response);
    await act(async () => { drops.refreshAllDrops(); });
    await act(async () => { drops.refreshVenueDrops("A"); });
    expect(drops.dropsByVenueId.get("A")).toEqual([]);
    expect(container.textContent).toBe("est. £6.50");
  });

  it("removes a drop withdrawn after the open pub's read at the next city refresh", async () => {
    const withdrawn = pricedDrop("withdrawn-after-read");
    let venueRows = [withdrawn];
    let answerReread: (() => void) | undefined;
    vi.mocked(fetch).mockImplementation(async (input) => {
      if (!String(input).includes("venueId=A")) return { ok: true, json: async () => ({ drops: [] }) } as Response;
      const drops = venueRows;
      if (drops.length === 0) await new Promise<void>((resolve) => { answerReread = resolve; });
      return { ok: true, json: async () => ({ drops }) } as Response;
    });
    await act(async () => root.render(createElement(SelectedPub, { venueId: "A" })));
    expect(container.textContent).toBe("£4.70");
    venueRows = [];
    await act(async () => { drops.refreshAllDrops(); });
    expect(drops.venueDropStatus.get("A")).toBe("ready");
    expect(container.textContent).toBe("£4.70");
    await act(async () => answerReread?.());
    expect(drops.dropsByVenueId.get("A")).toEqual([]);
    expect(drops.venueDropStatus.get("A")).toBe("ready");
    expect(container.textContent).toBe("est. £6.50");
  });

  it.each(["failure", "cancellation"])("retains observed rows during refresh and %s", async (outcome) => {
    const row = pricedDrop("held-price");
    vi.mocked(fetch).mockImplementation(async (input) => ({
      ok: true, json: async () => ({ drops: String(input).includes("venueId=A") ? [row] : [] }),
    } as Response));
    await act(async () => root.render(createElement(SelectedPub, { venueId: "A" })));
    let fail!: (reason: Error) => void;
    vi.mocked(fetch).mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = reject; }));
    let cancel!: () => void;
    await act(async () => { cancel = drops.refreshVenueDrops("A"); });
    expect(container.textContent).toBe("£4.70");
    expect(drops.dropsByVenueId.get("A")).toEqual([row]);
    await act(async () => {
      if (outcome === "cancellation") cancel();
      else fail(new Error("offline"));
    });
    expect(container.textContent).toBe("£4.70");
    expect(drops.dropsByVenueId.get("A")).toEqual([row]);
    expect(drops.venueDropStatus.get("A")).toBe("unavailable");
  });
});
