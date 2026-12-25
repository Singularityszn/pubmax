import { describe, expect, it } from "vitest";

import {
  transitionPlanShortlistVoteReturn as transition,
  type PlanShortlistVoteReturnState as State,
} from "@/lib/planShortlistVoteReturn";

const choice = { at: 100, venueId: "pub-a", planId: "plan-a", accountId: "account-a" };
const idle: State = { phase: "idle" };

describe("shortlist vote return lifecycle", () => {
  it("requires an account-bound saved choice before starting a fresh check", () => {
    expect(transition(idle, { type: "restore_started", choice, accountId: "account-a", requestId: 1 })).toEqual({
      phase: "loading", choice, accountId: "account-a", requestId: 1,
    });
    const unbound = { ...choice, accountId: null };
    expect(transition(idle, { type: "restore_started", choice: unbound, accountId: "account-a", requestId: 1 })).toBe(idle);
  });

  it("turns fresh options into explicit confirmation or a fresh-choice prompt", () => {
    const loading: State = { phase: "loading", choice, accountId: "account-a", requestId: 7 };
    expect(transition(loading, { type: "fresh_options", accountId: "account-a", requestId: 7, eligibleVenueIds: ["pub-a"], confirmed: false })).toEqual({
      phase: "confirmation", choice, accountId: "account-a", selectedVenueId: "pub-a",
    });
    expect(transition(loading, { type: "fresh_options", accountId: "account-a", requestId: 7, eligibleVenueIds: ["pub-b"], confirmed: false })).toEqual({
      phase: "confirmation", choice, accountId: "account-a", selectedVenueId: null,
    });
  });

  it("refuses stale account and request responses by identity", () => {
    const loading: State = { phase: "loading", choice, accountId: "account-a", requestId: 7 };
    expect(transition(loading, { type: "fresh_options", accountId: "account-b", requestId: 7, eligibleVenueIds: ["pub-a"], confirmed: false })).toBe(loading);
    expect(transition(loading, { type: "fresh_options", accountId: "account-a", requestId: 8, eligibleVenueIds: ["pub-a"], confirmed: false })).toBe(loading);
    expect(transition(loading, { type: "identity_changed", accountId: "account-b" })).toEqual({ phase: "cancelled", reason: "identity_changed" });
  });

  it("requires a fresh eligible selection and explicit confirmation before posting", () => {
    const confirmation: State = { phase: "confirmation", choice, accountId: "account-a", selectedVenueId: "pub-a" };
    expect(transition(confirmation, { type: "choose", accountId: "account-a", venueId: "pub-b", eligibleVenueIds: ["pub-a"] })).toBe(confirmation);
    expect(transition(confirmation, { type: "submit_started", accountId: "account-a", venueId: "pub-a", requestId: 4, eligibleVenueIds: ["pub-b"] })).toBe(confirmation);
    expect(transition(confirmation, { type: "submit_started", accountId: "account-a", venueId: "pub-a", requestId: 4, eligibleVenueIds: ["pub-a"] })).toEqual({
      phase: "submitting", choice, accountId: "account-a", venueId: "pub-a", requestId: 4,
    });
  });

  it("keeps invite closure and request completion fenced", () => {
    const submitting: State = { phase: "submitting", choice, accountId: "account-a", venueId: "pub-a", requestId: 4 };
    expect(transition(submitting, { type: "submit_succeeded", accountId: "account-b", requestId: 4 })).toBe(submitting);
    expect(transition(submitting, { type: "submit_succeeded", accountId: "account-a", requestId: 5 })).toBe(submitting);
    expect(transition(submitting, { type: "invite_closed", accountId: "account-a" })).toEqual({ phase: "cancelled", reason: "invite_closed" });
    expect(transition(submitting, { type: "submit_succeeded", accountId: "account-a", requestId: 4 })).toEqual({ phase: "completed", accountId: "account-a" });
    const completed: State = { phase: "completed", accountId: "account-a" };
    expect(transition(completed, { type: "direct_submit", accountId: "account-a", venueId: "pub-b", requestId: 5, eligibleVenueIds: ["pub-b"] }).phase).toBe("submitting");
    const closed: State = { phase: "cancelled", reason: "invite_closed" };
    expect(transition(closed, { type: "direct_submit", accountId: "account-a", venueId: "pub-b", requestId: 6, eligibleVenueIds: ["pub-b"] })).toBe(closed);
  });
});
