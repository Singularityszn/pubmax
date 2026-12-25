// @vitest-environment jsdom

// "Rank it" on a pub page. Only a settled signed-out session may paint the
// sign-in door. A read that fails, answers late or answers nonsense stays a
// retry, and a read or a list from an account that has left never opens.

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({
  phase: "signed-in" as "unresolved" | "signed-in" | "signed-out",
  userId: "account-a" as string | null,
}));
vi.mock("@/components/auth/useViewerSession", () => ({
  useViewerSession: () => ({
    phase: session.phase,
    signedIn: session.phase === "signed-in",
    signedOut: session.phase === "signed-out",
    unresolved: session.phase === "unresolved",
  }),
}));
vi.mock("@/components/auth/AuthProvider", () => ({
  useAuth: () => ({ user: session.userId ? { id: session.userId } : null }),
}));

// One network double for both transports: the read answers the same whichever
// helper the component uses, so a red run shows the behaviour, not the wiring.
const net = vi.hoisted(() => ({ read: vi.fn<() => Promise<Response>>(), pending: undefined as Promise<void> | undefined, realComparison: false }));
vi.mock("@/lib/authedFetch", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/authedFetch")>();
  return {
    AuthActionSessionError: actual.AuthActionSessionError,
    AuthActionJsonParseError: actual.AuthActionJsonParseError,
    authedFetch: () => net.read(),
    authedActionJson: async () => {
      const response = await net.read();
      try { return { response, body: await response.json() }; }
      catch { throw new actual.AuthActionJsonParseError(response.status); }
    },
  };
});

vi.mock("@/components/social/ComparePubFlow", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/social/ComparePubFlow")>();
  return ({
  default: ({ entries, startVenue, onSaved, onClose }: {
    entries: Array<{ venueId: string }>;
    startVenue?: { id: string; name: string };
    onSaved: (entries: Array<{ venueId: string; place: number }>) => void;
    onClose: (value?: unknown, reason?: "refused") => void;
  }) => net.realComparison ? (
    <actual.default entries={entries as SocialPubRankingEntry[]} startVenue={startVenue} onSaved={onSaved} onClose={onClose} />
  ) : (
    <div data-testid="compare">
      <output>{`${startVenue?.id}:${entries.map((entry) => entry.venueId).join(",")}`}</output>
      <button type="button" onClick={() => onSaved([{ venueId: "lamb", place: 1 }, { venueId: "seven-stars", place: 2 }])}>Save compare</button>
      <button type="button" onClick={(event) => onClose(event)}>Close compare</button>
      <button type="button" onClick={() => onClose(net.pending)}>Close pending save</button>
      <button type="button" onClick={() => onClose(undefined, "refused")}>Close refused flow</button>
    </div>
  ),
});
});

import RankThisPub from "@/components/pubs/RankThisPub";
import { initialPubPageRanking, transitionPubPageRanking } from "@/lib/pubPageRankingSession";
import type { SocialPubRankingEntry } from "@/lib/socialPubRankings";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ENTRY = { venueId: "lamb", venueName: "The Lamb", band: "loved", place: 1, score: 10, listedPrice: 5.5 };

let host: HTMLDivElement;
let root: Root | null = null;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

async function flush() {
  await act(async () => {});
}

async function render() {
  await act(async () => {
    root!.render(<RankThisPub venueId="seven-stars" venueName="The Seven Stars" returnTo="/pubs/seven-stars" />);
  });
  await flush();
}

function rankButton(): HTMLButtonElement | null {
  return [...host.querySelectorAll("button")].find((button) => /^Rank it$|^Try ranking again$|^Ranked #/.test(button.textContent ?? "")) ?? null;
}

async function clickRank() {
  const button = rankButton();
  if (!button) throw new Error("missing Rank it");
  await act(async () => {
    button.click();
  });
  await flush();
}

function compare(): string | null {
  return host.querySelector("[data-testid=compare] output")?.textContent ?? null;
}

function notice(): string | null {
  return host.querySelector("[role=status]")?.textContent || null;
}

// The flow is fetched when it opens. These tests are about the ranking, not the wait.
beforeAll(() => import("@/components/social/ComparePubFlow"));

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  session.phase = "signed-in";
  session.userId = "account-a";
  net.read.mockReset();
  net.pending = undefined;
  net.realComparison = false;
});

describe("pub-page ranking transitions", () => {
  const scope = "account-a:seven-stars";
  const entries: SocialPubRankingEntry[] = [{ ...ENTRY, venueId: "seven-stars", band: "loved", place: 3 }];

  function comparing() {
    const reading = transitionPubPageRanking(initialPubPageRanking(scope, "seven-stars"), { type: "open" });
    return transitionPubPageRanking(reading, {
      type: "read", scope, requestId: reading.requestId, result: { kind: "entries", entries },
    });
  }

  it.each(["reader", "comparison"] as const)("clears private checkpoint after %s refusal", (source) => {
    const comparison = comparing();
    let refused;
    if (source === "reader") {
      const closed = transitionPubPageRanking(comparison, { type: "close", scope, requestId: comparison.requestId });
      const reading = transitionPubPageRanking(closed, { type: "open" });
      refused = transitionPubPageRanking(reading, {
        type: "read", scope, requestId: reading.requestId, result: { kind: "refused", message: "Access refused" },
      });
    } else {
      refused = transitionPubPageRanking(comparison, { type: "refused", scope, requestId: comparison.requestId, message: "Access refused" });
    }
    expect(refused.kind).toBe("refused");
    expect(refused.checkpoint).toBeNull();
    expect(transitionPubPageRanking(refused, { type: "saved", scope, requestId: comparison.requestId, entries })).toBe(refused);
  });

  it("does not publish a different pub's position", () => {
    const reading = transitionPubPageRanking(initialPubPageRanking(scope, "seven-stars"), { type: "open" });
    const opened = transitionPubPageRanking(reading, {
      type: "read", scope, requestId: reading.requestId, result: { kind: "entries", entries: [{ ...entries[0]!, venueId: "lamb" }] },
    });
    expect(opened.kind).toBe("comparing");
    expect(opened.checkpoint).toBeNull();
  });
});

it("keeps the real comparison's successful save after closing during its POST", async () => {
  net.realComparison = true;
  let finish!: (response: Response) => void;
  const write = new Promise<Response>((resolve) => { finish = resolve; });
  const savedEntries = [ENTRY, { ...ENTRY, venueId: "seven-stars", venueName: "The Seven Stars", place: 2 }];
  net.read.mockResolvedValueOnce(json({ entries: [] })).mockReturnValueOnce(write)
    .mockResolvedValueOnce(json({ entries: savedEntries }));
  await render();
  await clickRank();
  await act(async () => {
    document.querySelector<HTMLButtonElement>('[data-band="loved"]')!.click();
  });
  expect(net.read).toHaveBeenCalledTimes(2);
  await act(async () => {
    document.querySelector<HTMLButtonElement>('.comparePub__close')!.click();
  });
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  await act(async () => {
    finish(json({ entries: savedEntries }));
  });
  expect(rankButton()?.textContent).toBe("Ranked #2");
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
  vi.useRealTimers();
});

describe("RankThisPub", () => {
  it("retires the checkpoint when the comparison reports an access refusal", async () => {
    await render();
    net.read.mockResolvedValueOnce(json({ entries: [ENTRY, { ...ENTRY, venueId: "seven-stars", place: 2 }] }));
    await clickRank();
    await act(async () => [...host.querySelectorAll("button")].find((button) => button.textContent === "Close refused flow")!.click());
    expect(compare()).toBeNull();
    expect(rankButton()?.textContent).toBe("Rank it");
    expect(notice()).toBe("We could not confirm access to your ranking.");
  });

  it("drops a read that lands after the account changed", async () => {
    await render();
    let answer!: (response: Response) => void;
    net.read.mockReturnValueOnce(new Promise<Response>((resolve) => { answer = resolve; }));
    await clickRank();
    await clickRank();
    expect(net.read).toHaveBeenCalledTimes(1);

    session.userId = "account-b";
    await render();
    await act(async () => {
      answer(json({ entries: [ENTRY] }));
    });
    await flush();
    expect(compare()).toBeNull();
    expect(rankButton()?.disabled).toBe(false);
  });

  it("closes the previous account's list and its placing when the account changes", async () => {
    await render();
    net.read.mockResolvedValueOnce(json({ entries: [ENTRY] }));
    await clickRank();
    expect(compare()).toBe("seven-stars:lamb");
    const save = [...host.querySelectorAll("button")].find((button) => button.textContent === "Save compare");
    await act(async () => {
      save?.click();
    });
    expect(rankButton()?.textContent).toBe("Ranked #2");

    session.userId = "account-b";
    await render();
    expect(compare()).toBeNull();
    expect(rankButton()?.textContent).toBe("Rank it");
  });

  it("reconciles a closed write after its promise rejects", async () => {
    net.read.mockResolvedValueOnce(json({ entries: [ENTRY] }));
    await render();
    await clickRank();
    let rejectWrite!: (error: Error) => void;
    net.pending = new Promise<void>((_resolve, reject) => { rejectWrite = reject; });
    await act(async () => [...host.querySelectorAll("button")].find((button) => button.textContent === "Close pending save")!.click());
    expect(net.read).toHaveBeenCalledOnce();
    net.read.mockResolvedValueOnce(json({ entries: [ENTRY, { ...ENTRY, venueId: "seven-stars", place: 2 }] }));
    await act(async () => rejectWrite(new Error("The answer was lost")));
    expect(compare()).toBeNull();
    expect(rankButton()?.textContent).toBe("Ranked #2");
    expect(net.read).toHaveBeenCalledTimes(2);
  });
});
