/** @vitest-environment jsdom */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

let root: Root;
let host: HTMLDivElement;
let usePresence: typeof import("@/components/map/pubmap/useBasePricePresence").useBasePricePresence;
function View({ ids, evidence }: { ids: string[]; evidence: Map<string, string> }) {
  const result = usePresence(ids, evidence);
  return createElement("output", null, ids.map((id) => result.get(id) ?? "unknown").join(","));
}
beforeEach(async () => {
  vi.resetModules();
  usePresence = (await import("@/components/map/pubmap/useBasePricePresence")).useBasePricePresence;
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it("reuses completed base-pub reads and refreshes changed evidence", async () => {
  const fetcher = vi.fn(async (input: RequestInfo | URL) => {
    const ids = new URL(String(input), "http://localhost").searchParams.getAll("venueId");
    return Response.json({ presence: Object.fromEntries(ids.map((id) => [id, "absent"])) });
  });
  vi.stubGlobal("fetch", fetcher);
  const ids = Array.from({ length: 300 }, (_, index) => `venue-uk-n${index}`);
  const evidence = new Map(ids.map((id) => [id, "unchanged"]));
  await act(async () => root.render(createElement(View, { ids, evidence })));
  expect(fetcher.mock.calls.map(([input]) => new URL(String(input), "http://localhost").searchParams.getAll("venueId").length)).toEqual([200, 100]);
  expect(host.textContent?.split(",")[0]).toBe("absent");
  await act(async () => root.render(createElement(View, { ids: [...ids].reverse(), evidence })));
  expect(fetcher).toHaveBeenCalledTimes(2);
  const changed = new Map(evidence);
  changed.set(ids[0]!, "new price");
  await act(async () => root.render(createElement(View, { ids, evidence: changed })));
  expect(fetcher).toHaveBeenCalledTimes(3);
});

it("asks an older server again in its 100-id pieces and keeps that size for the page", async () => {
  const sizes = (calls: unknown[][]) => calls.map(([input]) => new URL(String(input), "http://localhost").searchParams.getAll("venueId").length);
  const fetcher = vi.fn(async (input: RequestInfo | URL) => {
    const ids = new URL(String(input), "http://localhost").searchParams.getAll("venueId");
    if (ids.length > 100) return new Response(null, { status: 400 });
    return Response.json({ presence: Object.fromEntries(ids.map((id) => [id, "absent"])) });
  });
  vi.stubGlobal("fetch", fetcher);
  const ids = Array.from({ length: 300 }, (_, index) => `venue-uk-n${index}`);
  await act(async () => root.render(createElement(View, { ids, evidence: new Map() })));
  expect(sizes(fetcher.mock.calls)).toEqual([200, 100, 100, 100]);
  expect(host.textContent?.split(",").every((value) => value === "absent")).toBe(true);
  const later = Array.from({ length: 150 }, (_, index) => `venue-uk-w${index}`);
  await act(async () => root.render(createElement(View, { ids: later, evidence: new Map() })));
  expect(sizes(fetcher.mock.calls.slice(4))).toEqual([100, 50]);
});

it("does not cache unknown reads", async () => {
  const fetcher = vi.fn(async () => Response.json({ presence: {} }));
  vi.stubGlobal("fetch", fetcher);
  const ids = ["venue-uk-n1"];
  const evidence = new Map([[ids[0]!, "unchanged"]]);
  await act(async () => root.render(createElement(View, { ids, evidence })));
  expect(host.textContent).toBe("unknown");
  await act(async () => root.render(null));
  await act(async () => root.render(createElement(View, { ids, evidence })));
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it("checks again once after a rate limit and withholds the estimate until then", async () => {
  vi.useFakeTimers();
  try {
    const ids = ["venue-uk-n25"];
    const fetcher = vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 429, headers: { "Retry-After": "60" } }))
      .mockResolvedValueOnce(Response.json({ presence: { [ids[0]!]: "absent" } }));
    vi.stubGlobal("fetch", fetcher);
    await act(async () => root.render(createElement(View, { ids, evidence: new Map() })));
    await act(async () => { await vi.advanceTimersByTimeAsync(59_999); });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(host.textContent).toBe("unknown");
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(host.textContent).toBe("absent");
  } finally { vi.useRealTimers(); }
});

it("cancels a rate-limited read when the price evidence changes", async () => {
  vi.useFakeTimers();
  try {
    const ids = ["venue-uk-n25"];
    const fetcher = vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 429, headers: { "Retry-After": "60" } }))
      .mockResolvedValue(Response.json({ presence: { [ids[0]!]: "present" } }));
    vi.stubGlobal("fetch", fetcher);
    await act(async () => root.render(createElement(View, { ids, evidence: new Map() })));
    const evidence = new Map([[ids[0]!, "community price"]]);
    await act(async () => root.render(createElement(View, { ids, evidence })));
    await act(async () => { await vi.advanceTimersByTimeAsync(61_000); });
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(host.textContent).toBe("present");
  } finally { vi.useRealTimers(); }
});

it("stops after two refusals and never caches them as absence", async () => {
  vi.useFakeTimers();
  try {
    const fetcher = vi.fn(async () => new Response(null, { status: 429, headers: { "Retry-After": "60" } }));
    vi.stubGlobal("fetch", fetcher);
    await act(async () => root.render(createElement(View, { ids: ["venue-uk-n25"], evidence: new Map() })));
    await act(async () => { await vi.advanceTimersByTimeAsync(180_000); });
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(host.textContent).toBe("unknown");
  } finally { vi.useRealTimers(); }
});

it("never restores an older absence after a report appeared and the local signal cleared", async () => {
  const id = "venue-uk-n25";
  const fetcher = vi.fn()
    .mockResolvedValueOnce(Response.json({ presence: { [id]: "absent" } }))
    .mockResolvedValueOnce(Response.json({ presence: { [id]: "present" } }))
    .mockResolvedValueOnce(Response.json({ presence: { [id]: "present" } }));
  vi.stubGlobal("fetch", fetcher);
  const render = (evidence: Map<string, string>) => act(async () => root.render(createElement(View, { ids: [id], evidence })));
  await render(new Map());
  expect(host.textContent).toBe("absent");
  await render(new Map([[id, "new price"]]));
  await render(new Map());
  expect(host.textContent).toBe("present");
});
