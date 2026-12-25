// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Summon mates: the dialog lists only the mates the server answers, posts the
// mates the person ticked, and its receipt names only the mates the server says
// it reached.

const state = vi.hoisted(() => ({
  phase: "signed-in" as "signed-in" | "signed-out",
  identityResolved: true,
  mates: [] as string[],
  posted: [] as unknown[],
  answer: { sent: [] as string[], failed: [] as string[] },
  read: null as null | (() => Promise<Response | null>),
  send: null as null | (() => Promise<Response>),
  reads: 0,
  warm: null as unknown,
  detail: { status: "missing" } as unknown,
  shared: [] as Array<{ title: string; text: string; url: string }>,
  shareOutcome: "shared" as "shared" | "cancelled" | "whatsapp" | "failed",
  copied: [] as string[],
  recorded: [] as string[][],
}));

vi.mock("@/components/auth/authContext", () => ({
  useAuth: () => ({ identityResolved: state.identityResolved }),
}));
vi.mock("@/lib/authClient", () => ({
  getAccessToken: async () => "test-token",
}));
vi.mock("@/components/auth/useViewerSession", () => ({
  useViewerSession: () => ({
    phase: state.phase,
    signedIn: state.phase === "signed-in",
    signedOut: state.phase === "signed-out",
    unresolved: false,
  }),
}));
vi.mock("@/components/identity/ContributionGateDialog", () => ({
  ContributionGateDialog: ({ mode, onClose }: { mode: string; onClose: () => void }) =>
    createElement("div", { "data-gate": mode },
      createElement("button", { onClick: onClose }, "Close gate")),
}));
vi.mock("@/lib/warmVenueDetail", () => ({
  getWarmedVenue: () => state.warm,
  warmVenueDetail: async () => state.detail,
}));
vi.mock("@/lib/shareSheet", () => ({
  shareNightObject: async (payload: { title: string; text: string; url: string }) => {
    state.shared.push(payload);
    return state.shareOutcome;
  },
  recordShare: (...args: string[]) => { state.recorded.push(args); },
}));
vi.mock("@/lib/authedFetch", () => ({
  signedInActionFetch: async () => {
    state.reads += 1;
    return state.read ? state.read() : Response.json({ mates: state.mates });
  },
  authedActionFetch: async (_input: string, init: RequestInit) => {
    state.posted.push(JSON.parse(String(init.body)));
    if (state.send) return state.send();
    return Response.json(state.answer, { status: 201 });
  },
}));

vi.mock("@/components/ui/sheet", () => ({
  Sheet: ({ title, children, onClose }: { title: string; children: React.ReactNode; onClose: () => void }) =>
    createElement("section", { "aria-label": title }, children, createElement("button", { onClick: onClose }, "Close picker")),
}));
import SummonMatesDialog from "@/components/map/inspector/SummonMatesDialog";
import { setProviderIdentity } from "@/lib/authProviderRevision";
import { groupVenuePrices, type Venue, type VenuePrice } from "@/lib/venues";

const venue = { id: "pub-lamb", name: "The Lamb", kind: "pub" } as Venue;
const SOURCE = "https://www.pint-prices.com/pub/94%20Lamb's%20Conduit%20Street/The%20Lamb";
const STATEMENT = "£4.50 for members, Monday to Thursday before 7pm";

/** The Lamb as the public detail route answers it, with one conditional listed row. */
function lambDetail(readAt = "2026-11-09T13:07:13+00:00"): Venue {
  const [grouped] = groupVenuePrices([{
    app_price_id: "app_price_lamb_1",
    pub_name: "The Lamb",
    pint_name: "Amstel",
    measure: "pint",
    price_gbp: 4.5,
    price_text: STATEMENT,
    address: "94 Lamb's Conduit Street, London, WC1N 3LZ",
    latitude: 51.5226,
    longitude: -0.1188,
    pub_url: SOURCE,
    scraped_at_values: readAt,
  } as VenuePrice]);
  return { ...grouped!, id: "pub-lamb" };
}

function preview(): string | null {
  return document.querySelector("[data-summon-preview]")?.textContent ?? null;
}

let container: HTMLDivElement;
let root: Root;

/** Wait for the event, not for time: the read or the send has landed. */
async function until(check: () => unknown): Promise<void> {
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(check()).toBeTruthy();
  });
}

function button(name: RegExp): HTMLButtonElement {
  const found = [...document.querySelectorAll("button")].find((entry) => name.test(entry.textContent ?? ""));
  if (!found) throw new Error(`no button ${name}`);
  return found;
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  state.phase = "signed-in";
  state.identityResolved = true;
  state.mates = [];
  state.posted = [];
  state.answer = { sent: [], failed: [] };
  state.read = null;
  state.send = null;
  state.reads = 0;
  state.warm = null;
  state.detail = { status: "missing" };
  state.shared = [];
  state.shareOutcome = "shared";
  state.copied = [];
  state.recorded = [];
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: async (text: string) => { state.copied.push(text); } },
  });
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-17T18:00:00Z"));
  setProviderIdentity("supabase", "account-a");
  setProviderIdentity("clerk", null);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  setProviderIdentity("supabase", null);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("SummonMatesDialog", () => {
  it.each([false, true])("loads the new account after slow identity resolution (old read pending: %s)", async (pendingRead) => {
    const auth = await vi.importActual<typeof import("@/lib/authedFetch")>("@/lib/authedFetch");
    let finishRead!: (response: Response) => void;
    if (pendingRead) state.read = () => new Promise<Response>((resolve) => { finishRead = resolve; });
    state.mates = ["ann"];
    await act(async () => root.render(createElement(SummonMatesDialog, { venue, onClose: () => {} })));

    vi.useFakeTimers();
    state.identityResolved = false;
    auth.publishAuthActionState({ status: "signed-in", identityResolved: false });
    state.read = () => auth.signedInActionFetch("/api/summon");
    vi.stubGlobal("fetch", async () => Response.json({ mates: ["bo"] }));
    await act(async () => { setProviderIdentity("supabase", "account-b"); });
    if (pendingRead) await act(async () => finishRead(Response.json({ mates: ["ann"] })));
    // The previous live failure exceeded the request helper's two-second readiness window.
    await act(async () => { await vi.advanceTimersByTimeAsync(2_001); });
    expect(document.body.textContent).not.toContain("@ann");
    expect(() => button(/^Sign in$/)).toThrow();

    state.identityResolved = true;
    auth.publishAuthActionState({ status: "signed-in", identityResolved: true });
    await act(async () => root.render(createElement(SummonMatesDialog, { venue, onClose: () => {} })));
    expect(document.body.textContent).toContain("@bo");
    expect(() => button(/^Sign in$/)).toThrow();
    expect(document.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked).toBe(false);
  });

  it.each(["read", "send"] as const)("discards a late %s response after an account change", async (operation) => {
    let finish!: (response: Response) => void;
    const pending = new Promise<Response>((resolve) => { finish = resolve; });
    state.mates = ["ann"];
    if (operation === "read") state.read = () => pending;
    await act(async () => root.render(createElement(SummonMatesDialog, { venue, onClose: () => {} })));
    if (operation === "send") {
      state.send = () => pending;
      act(() => document.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
      await act(async () => button(/Send to 1 mate/).click());
    }
    state.read = null;
    state.mates = ["bo"];
    await act(async () => { setProviderIdentity("supabase", "account-b"); });
    await act(async () => finish(Response.json(
      operation === "read" ? { mates: ["ann"] } : { sent: ["ann"], failed: [] },
    )));
    expect(document.body.textContent).not.toContain("@ann");
    expect(document.body.textContent).toContain("@bo");
    expect(document.querySelector('[data-summon-outcome="sent"]')).toBeNull();
  });

  it("sends the ticked mates and names only the ones the server reached", async () => {
    state.mates = ["ann", "bo", "cy"];
    state.answer = { sent: ["ann"], failed: ["cy"] };
    act(() => root.render(createElement(SummonMatesDialog, { venue, onClose: () => {} })));
    await until(() => document.querySelector('input[type="checkbox"]'));

    const boxes = [...document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    expect(boxes.map((box) => box.closest("label")?.textContent)).toEqual(["@ann", "@bo", "@cy"]);
    act(() => boxes[0]!.click());
    act(() => boxes[2]!.click());
    const time = document.querySelector<HTMLInputElement>('input[type="time"]')!;
    expect(button(/Send to 2 mates/).disabled).toBe(false);

    act(() => button(/Send to 2 mates/).click());
    await until(() => document.querySelector('[data-summon-outcome="sent"]'));

    expect(state.posted).toEqual([{ venueId: "pub-lamb", time: time.value, mates: ["ann", "cy"] }]);
    expect(state.recorded).toEqual([["summon", "message"]]);
    expect(document.querySelector('[role="status"]')?.textContent).toBe("Sent to @ann. They'll find it in Messages.");
    expect(document.querySelector('[role="alert"]')?.textContent).toContain("@cy");
  });

  it("shares no price from a saved device copy or when the detail cannot be read", async () => {
    state.phase = "signed-out";
    state.detail = { status: "found", venue: lambDetail(), savedAt: "2026-11-10T09:00:00Z" };
    await act(async () => root.render(createElement(SummonMatesDialog, { venue, onClose: () => {} })));
    await act(async () => {});
    expect(preview()).toBeNull();
    await act(async () => button(/^Share a link$/).click());
    expect(state.shared[0]!.text).not.toContain("£4.50");
    expect(state.shared[0]!.text).toMatch(/^Come to The Lamb at .+\? It's on the PUBMAXX map\.$/);
  });

  it("keeps a question about two times out of direct messages and the arrival link", async () => {
    state.mates = ["ann"];
    state.warm = lambDetail();
    state.shareOutcome = "failed";
    await act(async () => root.render(createElement(SummonMatesDialog, { venue, onClose: () => {} })));
    act(() => document.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    act(() => button(/^Offer two times$/).click());
    const change = (index: number, value: string) => act(() => {
      const input = document.querySelectorAll<HTMLInputElement>('input[type="time"]')[index]!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    change(0, "18:00");
    change(1, "18:00");
    await act(async () => button(/^Share both times$/).click());
    expect(state.shared).toEqual([]);
    change(1, "19:30");
    act(() => document.querySelector("form")!.requestSubmit());
    expect(state.posted).toEqual([]);
    await act(async () => button(/^Share both times$/).click());
    const question = state.shared[0]!;
    expect(question.url).toMatch(/\/map\?sel=pub-lamb$/);
    expect(question.text).toContain("6pm or 7:30pm");
    expect(state.copied).toEqual([`${question.text}\n${question.url}`]);
    expect(question.text).not.toMatch(/ann|£/);
    act(() => button(/^Use 7:30pm$/).click());
    await act(async () => button(/^Share a link instead$/).click());
    expect(new URL(state.shared.at(-1)!.url).searchParams.get("meet")).toBe("19:30");
    expect(state.posted).toEqual([]);
  });
});
