// @vitest-environment jsdom

// Rank at the moment: the card below a receipt. It never renders for a
// signed-out viewer, it asks "Which did you prefer?" at most three times per
// visit, it shows names and listed prices but no score, and "Tell your lot"
// rides the save only when the person turned it on.

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ signedIn: true, userId: "receipt-owner" }));
vi.mock("@/components/auth/AuthProvider", () => ({
  useAuth: () => ({
    user: { id: session.userId },
    session: { user: { id: session.userId }, access_token: "fixture-token" },
    rejectedContributionAuth: null,
  }),
}));
vi.mock("@/components/identity/ContributionGateDialog", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/components/identity/ContributionGateDialog")>(),
  useContributionGate: () => ({
    requestContribution: async (action: (auth: { userId: string; accessToken: string }) => unknown) => {
      await action({ userId: session.userId, accessToken: "fixture-token" });
    },
    contributionGateDialog: null,
  }),
}));
vi.mock("@/components/auth/useViewerSession", () => ({
  useViewerSession: () => ({
    phase: session.signedIn ? "signed-in" : "signed-out",
    signedIn: session.signedIn,
    signedOut: !session.signedIn,
    unresolved: false,
  }),
}));

const net = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock("@/lib/authedFetch", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/authedFetch")>(),
  authedFetch: net.get,
  authedActionJson: net.post,
}));

import RankAfterVisitCard from "@/components/pubs/RankAfterVisitCard";
import DiaryLogPanel from "@/components/diary/DiaryLogPanel";
import { __resetTellYourLot } from "@/components/pubs/useTellYourLot";
import { setProviderIdentity } from "@/lib/authProviderRevision";
import { startSocialPubComparison, type SocialPubRankingEntry } from "@/lib/socialPubRankings";
import {
  startVisitRanking, transitionVisitRanking,
  type VisitRankingEventInput, type VisitRankingState,
} from "@/lib/rankAfterVisitState";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Sixteen loved pubs: an unbounded binary search would ask four or five times.
const LIST: SocialPubRankingEntry[] = Array.from({ length: 16 }, (_, index) => ({
  venueId: `pub-${index}`,
  venueName: `The Pub ${index}`,
  band: "loved",
  place: index + 1,
  score: 10 - index * 0.2,
  listedPrice: 5 + index / 10,
}));

describe("post-visit ranking transitions", () => {
  const scope = { venueId: "seven-stars", accountRevision: 7 };
  const list = { entries: LIST, subject: { venueId: scope.venueId, venueName: "The Seven Stars", listedPrice: null } };
  const step = (state: VisitRankingState, event: VisitRankingEventInput) => transitionVisitRanking(state, { ...scope, ...event }, 3);
  const loading = startVisitRanking(scope);
  const band = step(loading, { type: "read", requestId: 0, result: { kind: "entries", list } });
  const unavailable = step(loading, { type: "read", requestId: 0, result: { kind: "unavailable" } });
  const session = startSocialPubComparison(LIST.map((entry) => entry.venueId), scope.venueId);
  const comparing = step(band, { type: "compare", band: "loved", session });
  const saving = step(band, { type: "save" });
  const pending = { band: "loved" as const, neighbours: { aboveVenueId: null, belowVenueId: "pub-0" }, shareRequested: true, uncertain: true };
  const checking = step(saving, { type: "check", pending });
  const recover = step(checking, { type: "read", requestId: checking.requestId, result: { kind: "unavailable" } });
  const refused = step(saving, { type: "refused", requestId: saving.requestId });
  const landed = { ...list, entries: [{ venueId: scope.venueId, venueName: "The Seven Stars", band: "loved" as const, place: 1, score: 10 }, ...LIST] };
  const cases: [string, VisitRankingState, VisitRankingEventInput, VisitRankingState["kind"]][] = [
    ["load", loading, { type: "read", requestId: 0, result: { kind: "entries", list } }, "band"],
    ["load outage", loading, { type: "read", requestId: 0, result: { kind: "unavailable" } }, "unavailable"],
    ["retry load", unavailable, { type: "retry" }, "loading"],
    ["begin comparison", band, { type: "compare", band: "loved", session }, "compare"],
    ["answer comparison", comparing, { type: "answer", session }, "compare"],
    ["start save", band, { type: "save" }, "saving"],
    ["acknowledge save", saving, { type: "saved", requestId: saving.requestId, entries: landed.entries, shared: false }, "done"],
    ["reject before write", saving, { type: "rejected", requestId: saving.requestId, notice: "retryable" }, "band"],
    ["refuse access", saving, { type: "refused", requestId: saving.requestId }, "refused"],
    ["check uncertain save", saving, { type: "check", pending }, "checking"],
    ["unavailable readback", checking, { type: "read", requestId: checking.requestId, result: { kind: "unavailable" } }, "recover"],
    ["retry readback", recover, { type: "check", pending }, "checking"],
    ["confirm recovered placement", checking, { type: "read", requestId: checking.requestId, result: { kind: "entries", list: landed } }, "done"],
    ["renew explicit choice", checking, { type: "read", requestId: checking.requestId, result: { kind: "entries", list } }, "band"],
  ];
  it.each(cases)("accepts %s", (_name, state, event, kind) => {
    const next = step(state, event);
    expect(next).not.toBe(state);
    expect(next.kind).toBe(kind);
  });

  it.each([
    ["second save", saving, { type: "save" }],
    ["second readback", checking, { type: "check", pending }],
    ["retired retry", refused, { type: "retry" }],
    ["refusal after settled read", band, { type: "refused", requestId: 0 }],
    ["late save answer", checking, { type: "saved", requestId: saving.requestId, entries: landed.entries, shared: true }],
    ["old load answer", step(unavailable, { type: "retry" }), { type: "read", requestId: 0, result: { kind: "entries", list } }],
    ["question beyond cap", { ...comparing, asked: 3 }, { type: "answer", session }],
  ] satisfies [string, VisitRankingState, VisitRankingEventInput][])("refuses %s without changing state", (_name, state, event) => {
    expect(step(state, event)).toBe(state);
  });

  it("drops another account or venue's answer without retaining private data", () => {
    const event = { type: "read" as const, requestId: 0, result: { kind: "entries" as const, list } };
    expect(transitionVisitRanking(loading, { ...scope, ...event, accountRevision: 8 }, 3)).toBe(loading);
    expect(transitionVisitRanking(loading, { ...scope, ...event, venueId: "another-pub" }, 3)).toBe(loading);
    expect(refused).not.toHaveProperty("loaded");
  });
});

let host: HTMLDivElement;
let root: Root | null = null;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

async function flush() {
  await act(async () => {});
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((accept) => { resolve = accept; });
  return { promise, resolve };
}

async function receipt() {
  root = createRoot(host);
  await act(async () => {
    root!.render(<DiaryLogPanel venueId="seven-stars" venueName="The Seven Stars" />);
  });
  await click('[data-testid="diary-log-open"]');
  await click('[data-testid="diary-log-submit"]');
  expect(host.querySelector(".visitReportOk")).not.toBeNull();
}

async function render(visits = [{ venueId: "seven-stars", venueName: "The Seven Stars" }]) {
  root = createRoot(host);
  await act(async () => {
    root!.render(<RankAfterVisitCard visits={visits} />);
  });
  await flush();
}

function click(selector: string) {
  const element = host.querySelector<HTMLElement>(selector);
  if (!element) throw new Error(`missing ${selector}`);
  return act(async () => {
    element.click();
  });
}

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  session.signedIn = true;
  session.userId = "receipt-owner";
  setProviderIdentity("supabase", session.userId);
  vi.stubGlobal("fetch", vi.fn(async () => json({
    entry: { visitedOn: "2026-11-17" }, shared: false,
  }, 201)));
  window.localStorage.clear();
  __resetTellYourLot();
  net.get.mockReset();
  net.post.mockReset();
  net.get.mockImplementation(async () =>
    json({ entries: LIST, subject: { venueId: "seven-stars", venueName: "The Seven Stars", listedPrice: 5.2 } }),
  );
  net.post.mockImplementation(async (_url: string, init: RequestInit) => ({
    response: json({}),
    body: { entries: [...LIST, { ...LIST[0], venueId: "seven-stars", band: JSON.parse(String(init.body)).band }], shared: JSON.parse(String(init.body)).shareToLot === true },
  }));
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
  vi.unstubAllGlobals();
});

describe("RankAfterVisitCard", () => {
  it("checks a lost committed answer without repeating its public share", async () => {
    let saved = false;
    let shares = 0;
    const check = deferred<Response>();
    net.get.mockImplementation(async () => saved ? check.promise : json({ entries: [], subject: { venueId: "seven-stars", venueName: "The Seven Stars", listedPrice: 5.2 } }));
    net.post.mockImplementation(async (_url: string, init: RequestInit) => {
      saved = true;
      if (JSON.parse(String(init.body)).shareToLot) shares += 1;
      throw new TypeError("The response was lost");
    });
    await receipt();
    await click('.rankAfterVisit__lot input');
    await click('[data-band="loved"]');
    expect(host.querySelector('[data-band]')).toBeNull();
    await act(async () => check.resolve(json({ entries: [{ ...LIST[0], venueId: "seven-stars" }] })));
    expect(host.querySelector('[data-testid="rank-after-visit"]')?.textContent).toContain("is in your pubs, ranked.");
    expect(host.textContent).not.toContain("Your lot will see it.");
    expect(host.textContent).not.toContain("It stayed private this time.");
    expect(shares).toBe(1);
    expect(net.post).toHaveBeenCalledTimes(1);
  });

  it("checks a possibly committed server outage and keeps a failed check locked", async () => {
    await receipt();
    net.post.mockResolvedValue({ response: json({}, 503), body: { code: "RANKING_UNAVAILABLE", retryable: true } });
    net.get.mockResolvedValue(json({ error: "Temporarily unavailable" }, 503));
    await click('[data-band="not_for_me"]');
    expect(host.querySelector('[data-band]')).toBeNull();
    expect(host.querySelector('[data-testid="rank-after-visit-retry"]')).not.toBeNull();
    net.get.mockResolvedValue(json({ entries: [{ ...LIST[0], venueId: "seven-stars", band: "not_for_me" }] }));
    await click('[data-testid="rank-after-visit-retry"]');
    expect(host.textContent).toContain("is in your pubs, ranked.");
    expect(net.post).toHaveBeenCalledTimes(1);
  });

  it("does not restore an old account's held list into the receipt", async () => {
    const previous = deferred<Response>();
    net.get.mockReturnValueOnce(previous.promise);
    await receipt();
    await act(async () => {
      session.userId = "next-owner";
      setProviderIdentity("supabase", session.userId);
      root!.render(<DiaryLogPanel venueId="seven-stars" venueName="The Seven Stars" />);
    });
    await act(async () => previous.resolve(json({ entries: [], subject: { venueId: "seven-stars", venueName: "Old private name", listedPrice: 5.2 } })));
    expect(host.textContent).not.toContain("Old private name");
    await click('[data-band="loved"]');
    expect(host.querySelector('[data-testid="rank-after-visit-new"]')).not.toBeNull();
  });

  it("permits only one save when the same band is tapped twice before repaint", async () => {
    await receipt();
    const answer = deferred<{ response: Response; body: unknown }>();
    let placements = 0;
    net.post.mockImplementation(() => { placements += 1; return answer.promise; });
    const band = host.querySelector<HTMLElement>('[data-band="not_for_me"]')!;
    await act(async () => { band.click(); band.click(); });
    expect(placements).toBe(1);
    await act(async () => answer.resolve({ response: json({}), body: { entries: [{ ...LIST[0], venueId: "seven-stars", band: "not_for_me" }] } }));
    expect(host.textContent).toContain("is in your pubs, ranked.");
  });

  it("renders nothing for a signed-out viewer and never asks the list", async () => {
    session.signedIn = false;
    await render();
    expect(host.innerHTML).toBe("");
    expect(net.get).not.toHaveBeenCalled();
  });

  it("sends shareToLot only when Tell your lot is on, and remembers it on this device", async () => {
    await render();
    const toggle = host.querySelector<HTMLInputElement>('.rankAfterVisit__lot input')!;
    expect(toggle.checked).toBe(false);
    await act(async () => {
      toggle.click();
    });
    expect(window.localStorage.getItem("pubmax.tellYourLot.v1")).toBe("on");
    // Skip saves nothing and the card steps aside: the receipt above stays.
    await click('[data-testid="rank-after-visit-skip"]');
    expect(net.post).not.toHaveBeenCalled();
    expect(host.innerHTML).toBe("");

    await act(async () => root!.unmount());
    await render();
    await click('[data-band="not_for_me"]');
    await flush();
    const sent = JSON.parse(String(net.post.mock.calls[0]![1].body));
    expect(sent.shareToLot).toBe(true);
    expect(host.textContent).toContain("Your lot will see it.");
  });
});
