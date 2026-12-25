import { describe, expect, it } from "vitest";

import {
  startComparison,
  transitionComparison,
  type ComparisonFlow,
  type ComparisonPlan,
  type ComparisonView,
} from "@/lib/rankingComparisonFlow";
import type { SocialPubBand, SocialPubRankingEntry } from "@/lib/socialPubRankings";

const lamb = { id: "lamb", name: "The Lamb" };
const crown: SocialPubRankingEntry = { venueId: "crown", venueName: "The Crown", band: "loved", place: 1, score: 10 };
const saved: SocialPubRankingEntry[] = [crown, { venueId: "lamb", venueName: "The Lamb", band: "fine", place: 2, score: 6.7 }];
const ask: ComparisonPlan = { band: "loved", session: { band: ["crown"], low: 0, high: 1 }, opponent: "crown", neighbours: { aboveVenueId: null, belowVenueId: "crown" } };
const slot = (band: SocialPubBand = "fine"): ComparisonPlan => ({ band, session: { band: [], low: 0, high: 0 }, opponent: null, neighbours: { aboveVenueId: null, belowVenueId: null } });

function at(view: ComparisonView, patch: Partial<ComparisonFlow> = {}): ComparisonFlow {
  return { ...startComparison(7, [crown]), attempt: 1, view, ...patch };
}
const saving = at({ step: "saving", venue: lamb, band: "fine", neighbours: { aboveVenueId: null, belowVenueId: null }, attempt: 1 }, { uncertain: true });
const checkingLost = at({ step: "checking", venue: lamb, unsettled: { kind: "lost", band: "fine", neighbours: { aboveVenueId: null, belowVenueId: null } }, attempt: 2 }, { attempt: 2, uncertain: true });

describe("comparison flow transitions", () => {
  it("closes on an account switch and on nothing else", () => {
    expect(transitionComparison(saving, { type: "account_changed", account: 8 }).flow.view).toEqual({ step: "closed", reason: "dismissed" });
    expect(transitionComparison(saving, { type: "account_changed", account: 7 }).flow).toBe(saving);
  });

  it.each([
    ["an answer for another attempt", saving, { type: "save_answered", attempt: 9, account: 7, answer: { kind: "saved", entries: saved } }],
    ["an answer for another account", saving, { type: "save_answered", attempt: 1, account: 8, answer: { kind: "saved", entries: saved } }],
    ["a list read for another attempt", checkingLost, { type: "list_read", attempt: 1, account: 7, read: { kind: "refused" } }],
    ["a list read while saving", saving, { type: "list_read", attempt: 1, account: 7, read: { kind: "refused" } }],
    ["a band while comparing", at({ step: "compare", venue: lamb, plan: ask, asked: 0, notice: null }), { type: "band_chosen", plan: slot() }],
    ["a pick while saving", saving, { type: "pick", venue: lamb }],
    ["a check while saving", saving, { type: "check_again" }],
    ["rank another while checking", checkingLost, { type: "rank_another" }],
    ["any event once closed", at({ step: "closed", reason: "dismissed" }), { type: "save_answered", attempt: 1, account: 7, answer: { kind: "saved", entries: saved } }],
    ["a second close", at({ step: "closed", reason: "refused" }), { type: "dismiss" }],
  ] as const)("refuses %s with the same state and no effect", (_label, from, event) => {
    const result = transitionComparison(from, event);
    expect(result.flow).toBe(from);
    expect(result.effect).toBeNull();
  });
});
