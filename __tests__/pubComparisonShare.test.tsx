// @vitest-environment jsdom

import type { Route } from "next";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PubComparisonResultVenue } from "@/lib/pubComparison";

type Actor = { user: { id: string } | null; handle: string | null; accountRevision: number; providerAuthState?: string };
const state = vi.hoisted(() => ({ actor: { user: { id: "account-a" }, handle: "alice", accountRevision: 1 } as Actor, request: vi.fn() }));
vi.mock("@/components/auth/authContext", () => ({ useAuth: () => state.actor }));
vi.mock("@/lib/authedFetch", async (original) => ({
  ...await original<typeof import("@/lib/authedFetch")>(), authedActionJson: state.request,
}));
vi.mock("@/lib/analytics", () => ({ trackEvent: vi.fn() }));
import PubComparisonShare from "@/components/tools/PubComparisonShare";
import StreetRoundComparison from "@/components/drinks/StreetRoundComparison";

const venues: PubComparisonResultVenue[] = ["a", "b"].map((id) => ({
  id: `venue-${id}`, name: "The Crown", address: `${id} Street`, borough: "Islington", items: [],
  knownSubtotalPence: 500, totalPence: 500, walk: { status: "not-requested", minutes: null, method: null, timing: null },
  mapHref: `/map?sel=venue-${id}`,
}));
let container: HTMLDivElement;
let root: Root;
async function render() { await act(async () => { root.render(createElement(PubComparisonShare, { venues })); }); }
async function click(label: string) {
  const button = [...container.querySelectorAll("button")].find((node) => node.textContent?.trim() === label);
  expect(button, label).toBeTruthy();
  await act(async () => { button?.click(); });
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  state.actor = { user: { id: "account-a" }, handle: "alice", accountRevision: 1, providerAuthState: "authenticated" };
  state.request.mockReset();
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("shares a public round only on request and never forwards the visitor's URL or local choice in the link", async () => {
  const share = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { share });
  const previous = window.location.href;
  window.history.replaceState(null, "", "/borough/islington/drink/guinness?invite=private#draft");
  const pub = { latitude: 51.5, longitude: -0.1, date: "2026-11-09T12:00:00Z" };
  try {
    await act(async () => root.render(createElement(StreetRoundComparison, {
      path: "/borough/islington/drink/guinness#street-round" as Route,
      round: {
        street: "Upper Street", quantity: 4, drinkLabel: "Guinness", differencePence: 756,
        venues: [
          { ...pub, id: "venue-a", name: "The White Swan", pricePence: 421, totalPence: 1684 },
          { ...pub, id: "venue-b", name: "Hope & Anchor", pricePence: 610, totalPence: 2440 },
        ],
      },
    })));
    await click("Pick");
    expect(share).not.toHaveBeenCalled();
    await click("Share my pick");
    expect(share).toHaveBeenCalledOnce();
    const [payload] = share.mock.calls[0]!;
    expect(payload.url).toBe("https://pubmaxxing.com/borough/islington/drink/guinness#street-round");
    expect(payload.text).toContain("I’d pick The White Swan.");
    expect(payload.text).toContain("£16.84");
    expect(payload.text).toContain("£24.40");
    expect(payload.text).toContain("9 November 2026");
    expect(JSON.stringify(payload)).not.toContain("private");
  } finally {
    window.history.replaceState(null, "", previous);
  }
});

describe("comparison sign-in door", () => {
  it("asks about a fresh time without carrying the previous replies or exposing the order", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2027-01-01T18:00:00Z"));
    await render();
    await click("Add a station deadline");
    await click("Ask if either pub works");
    expect(container.textContent).not.toContain("Remove station deadline");
    expect(container.textContent).toContain("Neither pub");
    await click("1 only");
    await click("Copy meetup");
    const meeting = () => container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Meeting details"]');
    expect(meeting()?.value).toBe("📍 The Crown, a Street\nhttps://pubmaxxing.com/pubs/venue-a");
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    await click("Copy meetup");
    expect(writeText).toHaveBeenCalledWith("📍 The Crown, a Street\nhttps://pubmaxxing.com/pubs/venue-a");
    expect(container.textContent).toContain("Meetup copied for The Crown, a Street.");
    await click("2 only");
    expect(meeting()).toBeNull();
    expect(container.textContent).not.toContain("Copy meetup");
    expect(container.textContent).toContain("Try a third pub");
    await act(async () => {
      const time = container.querySelector<HTMLInputElement>('input[type="datetime-local"]')!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(time, "2027-05-23T19:00");
      time.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(container.textContent).not.toContain("Try a third pub");
    const text = container.querySelector("textarea")!.value;
    expect(text).toContain("23 May 2027");
    expect(text).toContain("19:00");
    expect(text).not.toMatch(/£|order|replies/i);
    for (const bad of ["2026-12-15T11:30", "2027-03-28T01:30", "2027-10-31T01:30"]) {
      await act(async () => {
        const time = container.querySelector<HTMLInputElement>('input[type="datetime-local"]')!;
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(time, bad);
        time.dispatchEvent(new Event("input", { bubbles: true }));
      });
      expect(container.querySelector("textarea")).toBeNull();
      expect(container.textContent).not.toContain("Load my conversations");
    }
  });

  it("invites a sign-in only after the session answers with nobody", async () => {
    state.actor = { user: null, handle: null, accountRevision: 1, providerAuthState: "unresolved" };
    await render();
    expect(container.textContent).not.toContain("Sign in");
    expect(container.textContent).not.toContain("Load my conversations");

    state.actor = { user: null, handle: null, accountRevision: 1, providerAuthState: "signed-out" };
    await render();
    expect(container.querySelector('a[href="/login?from=%2Fplan%23compare-pubs"]')?.textContent).toBe("Sign in");
  });

  it("never invites a signed-in reader to sign in", async () => {
    await render();
    expect(container.textContent).not.toContain("Sign in");
    expect(container.textContent).toContain("Load my conversations");
  });
});

describe("comparison private polls", () => {
  it("does not read conversations before the person asks", async () => {
    await render();
    expect(state.request).not.toHaveBeenCalled();
    expect(container.textContent).toContain("Load my conversations");
  });

  it("discards an old account's delayed conversation list", async () => {
    let finish: ((value: unknown) => void) | undefined;
    state.request.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    await render(); await click("Load my conversations");
    const signal = state.request.mock.calls[0]?.[1].signal as AbortSignal;
    state.actor = { user: { id: "account-b" }, handle: "bob", accountRevision: 2 };
    await render();
    expect(signal.aborted).toBe(true);
    await act(async () => { finish?.({ response: { ok: true }, body: { status: "ready", conversations: [{ id: "old-private", kind: "group", title: "Alice private group" }] } }); });
    expect(container.textContent).not.toContain("Alice private group");
    expect(container.textContent).toContain("Load my conversations");
  });

  it("sends only after selecting a conversation and retains the retry identity", async () => {
    state.request.mockResolvedValueOnce({ response: { ok: true }, body: { status: "ready", conversations: [{ id: "thread-one", kind: "group", title: "Our group", memberHandles: ["alice", "bob"] }] } });
    await render(); await click("Load my conversations");
    expect(state.request).toHaveBeenCalledTimes(1);
    const select = container.querySelector("select")!;
    await act(async () => { select.value = "thread-one"; select.dispatchEvent(new Event("change", { bubbles: true })); });
    state.request.mockRejectedValueOnce(new Error("network"));
    await click("Send this poll");
    const first = JSON.parse(state.request.mock.calls[1]?.[1].body as string);
    expect(first).toMatchObject({ action: "send", handle: "alice", poll: { question: "Which pub works for us?" } });
    expect(first.body).not.toMatch(/meeting|order|£/);
    expect(first.clientMessageId).toMatch(/^[a-f0-9-]{36}$/);
    expect(container.textContent).toContain("Check the conversation before retrying");
    state.request.mockResolvedValueOnce({ response: { ok: true }, body: {} });
    await click("Send this poll");
    expect(JSON.parse(state.request.mock.calls[2]?.[1].body as string).clientMessageId).toBe(first.clientMessageId);
    expect(container.textContent).toContain("Poll sent");
  });
});
