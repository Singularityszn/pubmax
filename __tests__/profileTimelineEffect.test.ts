import { beforeEach, describe, expect, it, vi } from "vitest";

const harness = vi.hoisted(() => ({
  effects: [] as Array<() => void | (() => void)>,
  setters: [] as Array<ReturnType<typeof vi.fn>>,
  states: [] as unknown[],
  loader: vi.fn(),
  post: vi.fn(),
}));

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return {
    ...actual,
    useCallback: <T,>(callback: T) => callback,
    useEffect: (effect: () => void | (() => void)) => {
      harness.effects.push(effect);
    },
    useMemo: <T,>(factory: () => T) => factory(),
    useRef: <T,>(initial: T) => ({ current: initial }),
    useState: <T,>(initial: T | (() => T)) => {
      const index = harness.states.length;
      harness.states.push(typeof initial === "function" ? (initial as () => T)() : initial);
      const setter = vi.fn((next: T | ((previous: T) => T)) => {
        const previous = harness.states[index] as T;
        harness.states[index] =
          typeof next === "function" ? (next as (value: T) => T)(previous) : next;
      });
      harness.setters.push(setter);
      return [harness.states[index] as T, setter];
    },
  };
});

vi.mock("@/lib/reactionClient", () => ({
  loadReactionSummaries: harness.loader,
  localReactionSummary: (mine: string[]) => ({ counts: {}, mine }),
  toggleReactionMine: (mine: string[], reaction: string) =>
    mine.includes(reaction)
      ? mine.filter((value) => value !== reaction)
      : [...mine, reaction],
  writeLocalReactions: vi.fn(),
}));

vi.mock("@/lib/optimisticToggle", () => ({
  postReactionToggle: harness.post,
}));

import ProfileTimeline from "@/components/profile/ProfileTimeline";
import { defined } from "@/__tests__/helpers/defined";
import type { FeedItem } from "@/lib/feed";

function timelineCards(timeline: { props: { children: unknown } }): Array<{ props: { item: FeedItem; onToggleReaction: (dropId: string, reaction: string) => Promise<boolean> } }> {
  const raw = timeline.props.children;
  const list = (Array.isArray(raw) ? raw.flat(2) : [raw]).filter(
    (child): child is { props: { item: FeedItem; onToggleReaction: (dropId: string, reaction: string) => Promise<boolean> } } =>
      Boolean(child && typeof child === "object" && "props" in child && (child as { props?: { item?: FeedItem } }).props?.item),
  );
  return list;
}

const DROP = {
  id: "drop-1",
  handle: "alice",
  priceGbp: 6.2,
  drink: "Lager",
  passedDownNote: "",
  era: "",
  provenance: "contributor",
  venueId: "venue-1",
  createdAt: "2026-08-05T20:00:00.000Z",
  vibeTags: [],
  pintPhotoUrl: null,
  venuePhotoUrl: null,
  venueName: "The Test Arms",
  venueMapUrl: "/map?sel=venue-1",
};

beforeEach(() => {
  harness.effects.length = 0;
  harness.setters.length = 0;
  harness.states.length = 0;
  harness.loader.mockReset();
  harness.post.mockReset();
});

describe("ProfileTimeline reaction effect cleanup", () => {
  it.each([
    { measure: "half", measureLabel: "" },
    { measure: "other", measureLabel: "Schooner" },
    { measure: "pint", measureLabel: "" },
    { measure: undefined, measureLabel: undefined },
  ])("retains the $measure serving for profile cards", (serving) => {
    const timeline = ProfileTimeline({ drops: [{ ...DROP, ...serving }] });
    const cards = timelineCards(timeline);
    expect(cards[0]?.props.item).toMatchObject(serving);
  });

  it("does not consume a successful loader result after cleanup aborts its effect", async () => {
    let resolveLoad!: (value: {
      summaries: Record<string, unknown>;
      retryableIds: Set<string>;
      aborted: boolean;
    }) => void;
    harness.loader.mockReturnValue(
      new Promise((resolve) => {
        resolveLoad = resolve;
      }),
    );

    ProfileTimeline({ drops: [DROP] });
    const cleanup = harness.effects[0]?.();

    resolveLoad({
      summaries: { "drop-1": { counts: { cheers: 1 }, mine: [] } },
      retryableIds: new Set(["drop-1"]),
      aborted: false,
    });
    cleanup?.();
    await Promise.resolve();
    await Promise.resolve();

    expect(harness.setters[0]).not.toHaveBeenCalled();
  });

  it("asks for reaction totals only for the cards on the first page", () => {
    harness.loader.mockResolvedValue({
      summaries: {},
      retryableIds: new Set<string>(),
      aborted: false,
    });
    const drops = Array.from({ length: 60 }, (_, index) => ({
      ...DROP,
      id: `drop-${index}`,
      createdAt: `2026-08-05T10:${String(index % 60).padStart(2, "0")}:00.000Z`,
    }));
    const timeline = ProfileTimeline({ drops });
    expect(timelineCards(timeline)).toHaveLength(50);
    harness.effects[0]?.();
    expect(harness.loader).toHaveBeenCalledTimes(1);
    expect(harness.loader.mock.calls[0]?.[0]).toHaveLength(50);
  });

  it("rolls a failed reaction back and reports failure to FeedCard", async () => {
    harness.loader.mockResolvedValue({
      summaries: {},
      retryableIds: new Set<string>(),
      aborted: false,
    });
    harness.post.mockResolvedValue({ kind: "failed" });

    const timeline = ProfileTimeline({ drops: [DROP] });
    const cards = timelineCards(timeline);
    const baseline = { "drop-1": { counts: { cheers: 2 }, mine: [] } };
    harness.states[0] = baseline;

    await expect(defined(cards[0]).props.onToggleReaction("drop-1", "cheers")).resolves.toBe(false);
    expect(harness.states[0]).toEqual(baseline);
    expect(harness.post).toHaveBeenCalledWith({
      id: "drop-1",
      actor: expect.any(String),
      reaction: "cheers",
    });
  });
});
