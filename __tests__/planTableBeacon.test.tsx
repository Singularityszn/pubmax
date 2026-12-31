// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import PlanTableBeacon from "@/components/plan/PlanTableBeacon";
import PlanNightPresentation from "@/components/plan/PlanNightPresentation";

const props = { planId: "11111111-1111-4111-8111-111111111111", memberToken: "member-a", ownerKey: "account-a:session-one", refreshKey: "route1:arrival1" };
function answer(canEdit = false) {
  return {
    visibility: "member", canEdit, routeRevision: 1, arrivalId: "arrival1",
    current: { venueId: "venue-first", venueName: "The First Pub", position: 0 },
    next: { venueId: "venue-next", venueName: "The Next Pub", position: 1 },
    beacon: { symbol: "star", note: "Upstairs, by the window", expiresAt: new Date(Date.now() + 60_000).toISOString() },
  };
}
let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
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
async function render(next = props) { await act(async () => { root.render(createElement(PlanTableBeacon, next)); }); }
async function click(text: string) {
  const button = [...document.querySelectorAll("button")].find((candidate) => candidate.textContent === text);
  if (!button) throw new Error(`Missing button: ${text}`);
  await act(async () => button.click());
}

describe("Find our table at its rendered boundary", () => {
  it("keeps the next pub out of the table sign while hidden stops load and after they are confirmed", async () => {
    let finish!: (response: Response) => void;
    const pending = new Promise<Response>(resolve => { finish = resolve; });
    vi.stubGlobal("fetch", vi.fn((url: string) => url.endsWith("/presentation") ? pending : Promise.resolve(Response.json(answer()))));
    await act(async () => {
      root.render(<PlanNightPresentation {...props} revision={1}><PlanTableBeacon {...props} /></PlanNightPresentation>);
    });
    expect(container.textContent).toContain("At The First Pub");
    expect(container.textContent).not.toContain("The Next Pub");
    await act(async () => finish(Response.json({ routeRevision: 1, memberId: "a", canEdit: false, mysteryEnabled: true })));
    expect(container.querySelector('a[href="/map?sel=venue-next"]')).toBeNull();
  });

  it("shows a member the pub, next pub, labelled symbol and full-screen sign", async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json(answer()));
    vi.stubGlobal("fetch", fetcher);
    await render();
    expect(fetcher.mock.calls[0]?.[1]).toMatchObject({ cache: "no-store", credentials: "same-origin" });
    expect(new Headers(fetcher.mock.calls[0]?.[1]?.headers).get("authorization")).toBe("Bearer member-a");
    expect(container.textContent).toContain("Upstairs, by the window");
    expect(container.querySelector('a[href="/map?sel=venue-first"]')?.textContent).toBe("The First Pub on the map");
    expect(container.querySelector('a[href="/map?sel=venue-next"]')?.textContent).toBe("Next: The Next Pub");
    expect(container.querySelector("form")).toBeNull();
    await click("Full screen");
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain("Star at The First Pub");
    expect(dialog?.getAttribute("aria-modal")).toBe("true");
    expect(document.activeElement).toBe(dialog);
    await act(async () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it("discards the old sign immediately on account change and ignores a late parsed response", async () => {
    let finish: (body: unknown) => void = () => {};
    const pending = new Promise((resolve) => { finish = resolve; });
    const fetcher = vi.fn()
      .mockResolvedValueOnce(Response.json(answer()))
      .mockResolvedValueOnce({ ok: true, json: () => pending })
      .mockResolvedValueOnce(Response.json({ ...answer(), beacon: null }));
    vi.stubGlobal("fetch", fetcher);
    await render();
    expect(container.textContent).toContain("Upstairs, by the window");
    await render({ ...props, ownerKey: "account-b:session-two" });
    expect(container.textContent).not.toContain("Upstairs, by the window");
    await render({ ...props, ownerKey: "account-c:session-three" });
    await act(async () => finish(answer()));
    expect(container.textContent).not.toContain("Upstairs, by the window");
    expect(container.textContent).toContain("No sign yet.");
  });

  it("expires the full-screen sign, then hides the private stop while a slow poll catches up", async () => {
    vi.useFakeTimers();
    const first = answer();
    first.beacon.expiresAt = new Date(Date.now() + 1_250).toISOString();
    const poll = Promise.withResolvers<Response>();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json(first)).mockReturnValueOnce(poll.promise));
    await render();
    await click("Full screen");

    await act(() => vi.advanceTimersByTimeAsync(1_249));
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain(first.beacon.note);
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(container.textContent).not.toContain(first.beacon.note);
    expect(container.textContent).toContain("No sign yet.");

    await act(() => vi.advanceTimersByTimeAsync(35_000 - 1_250));
    expect(container.textContent).toContain(first.current.venueName);
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(container.textContent).not.toContain(first.current.venueName);
    expect(container.textContent).not.toContain(first.next.venueName);
    await act(async () => poll.resolve(Response.json(answer())));
    expect(container.textContent).toContain(first.beacon.note);
  });

  it("clears a sign after an unsuccessful refresh and shows a retry", async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json(answer())).mockResolvedValueOnce(Response.json({ error: "Couldn't load the table sign." }, { status: 503 }));
    vi.stubGlobal("fetch", fetcher);
    await render();
    await act(async () => window.dispatchEvent(new Event("focus")));
    expect(container.textContent).not.toContain("Upstairs, by the window");
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("Couldn't load the table sign.");
    expect([...container.querySelectorAll("button")].some((button) => button.textContent === "Try again")).toBe(true);
  });
});
