import { describe, expect, it } from "vitest";

import {
  heldRanking,
  startRankingCheckpoint,
  transitionRankingCheckpoint,
  type RankingCheckpoint,
  type RankingCheckpointEvent,
} from "@/lib/rankingCheckpoint";

type List = string[];
const reading: RankingCheckpoint<List> = startRankingCheckpoint<List>();
const ready: RankingCheckpoint<List> = { phase: "ready", request: 1, session: "none", data: ["crown"], afterRetry: false };
const open: RankingCheckpoint<List> = { ...ready, session: "open" };
const unavailable: RankingCheckpoint<List> = { phase: "unavailable", request: 1, session: "none", kept: ["crown"] };

describe("ranking checkpoint transitions", () => {
  it("lets a refusal win in any live phase, including after early rows", () => {
    for (const from of [reading, ready, unavailable]) {
      const next = transitionRankingCheckpoint(from, { type: "answered", request: 1, outcome: { kind: "refused", readerInside: false } });
      expect(next).toEqual({ phase: "refused", request: 1, retired: false });
      expect(heldRanking(next)).toBeNull();
    }
  });

  it.each([
    ["an answer for an older request", ready, { type: "answered", request: 0, outcome: { kind: "refused", readerInside: true } }],
    ["a second list for a request already shown", ready, { type: "answered", request: 1, outcome: { kind: "data", data: ["swan"] } }],
    ["a late outage after early rows", ready, { type: "answered", request: 1, outcome: { kind: "unavailable" } }],
    ["any answer once refused", { phase: "refused", request: 1, retired: false }, { type: "answered", request: 1, outcome: { kind: "data", data: ["crown"] } }],
    ["a save once refused", { phase: "refused", request: 1, retired: false }, { type: "session_saved", data: ["crown"] }],
    ["a close once refused", { phase: "refused", request: 1, retired: false }, { type: "session_closed", refresh: true, refused: false }],
    ["opening a session while reading", reading, { type: "session_opened" }],
    ["opening a session that is open", open, { type: "session_opened" }],
  ] as const)("refuses %s with the same state", (_label, from, event) => {
    expect(transitionRankingCheckpoint(from as RankingCheckpoint<List>, event as RankingCheckpointEvent<List>)).toBe(from);
  });
});
