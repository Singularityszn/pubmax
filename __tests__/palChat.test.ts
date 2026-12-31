// Pub Pal chat pure answer shaping (lib/palChat): both concierge response shapes
// normalised into provenance-carrying cards, honest empty-state copy, and the
// non-negotiable provenance rule (a listing with no source label is dropped, not
// shown bare). Hermetic: fixed ISO instants, no real clock, house copy asserted
// to carry no em dash.
import { describe, expect, it } from "vitest";

import {
  DIRECTORY_PROVENANCE_LABEL,
  PAL_EMPTY_MESSAGE,
  palAnswerFromBody,
} from "@/lib/palChat";
import { defined } from "@/__tests__/helpers/defined";

const VENUE_BODY = {
  intent: { mood: ["cosy"], groupSize: 4 },
  intentSource: "deterministic",
  venues: [
    {
      id: "venue-1",
      name: "The Lamb",
      area: "Bloomsbury",
      lat: 51.5,
      lng: -0.12,
      cheapestPrice: 5.4,
      score: 0.9,
      reasons: ["In Bloomsbury", "A calmer fit"],
    },
  ],
};

const WHATS_ON_BODY = {
  mode: "whats-on",
  kind: "quiz",
  window: "tonight",
  area: "Chelsea",
  count: 1,
  message: "Found 1 verified quiz night in Chelsea tonight, each with its source.",
  listings: [
    {
      id: "wo-1",
      kind: "quiz",
      title: "Pub quiz",
      venue: "Sporting Page, Chelsea",
      venueId: "venue-9",
      startsAt: "2026-07-18T18:30:00Z",
      detail: "Starts 7pm, teams of up to 6",
      priceGbp: 2,
      confidence: "confirmed",
      source: { label: "Question One", url: "https://example.com/quiz" },
    },
  ],
};

// No user-facing string may carry an em dash (anti-AI-tell house rule).
function assertNoEmDash(value: string): void {
  expect(value.includes("—")).toBe(false);
}

describe("palAnswerFromBody — venue ranking", () => {
  it("shapes first-party rows into On-record cards with the lead reason as note", () => {
    const answer = palAnswerFromBody(VENUE_BODY);
    expect(answer.status).toBe("answered");
    expect(answer.cards).toHaveLength(1);
    expect(answer.cards[0]).toEqual({
      key: "venue-1",
      venueId: "venue-1",
      title: "The Lamb",
      place: "Bloomsbury",
      note: "In Bloomsbury",
      price: 5.4,
      provenance: { label: DIRECTORY_PROVENANCE_LABEL, kind: "directory" },
    });
  });

  it("refuses honestly on zero venue rows with the house empty-state line", () => {
    const answer = palAnswerFromBody({ venues: [] });
    expect(answer.status).toBe("empty");
    expect(answer.message).toBe(PAL_EMPTY_MESSAGE);
    expect(answer.message.toLowerCase()).toContain("i couldn't find that");
    assertNoEmDash(answer.message);
  });
});

describe("palAnswerFromBody — What's-On", () => {
  it("preserves the attributable source, confidence, and time on each card", () => {
    const answer = palAnswerFromBody(WHATS_ON_BODY);
    expect(answer.status).toBe("answered");
    expect(answer.cards[0]).toMatchObject({
      key: "wo-1",
      venueId: "venue-9",
      title: "Pub quiz",
      place: "Sporting Page, Chelsea",
      note: "Starts 7pm, teams of up to 6",
      price: 2,
      confidence: "confirmed",
      when: "2026-07-18T18:30:00Z",
      provenance: {
        label: "Question One",
        url: "https://example.com/quiz",
        kind: "whats-on",
      },
    });
  });

  it("drops a listing with no source label — provenance is non-negotiable", () => {
    const answer = palAnswerFromBody({
      mode: "whats-on",
      message: "Found 1 verified listing.",
      listings: [
        { id: "bad", title: "Unsourced", venue: "Nowhere", source: {} },
        WHATS_ON_BODY.listings[0],
      ],
    });
    expect(answer.cards).toHaveLength(1);
    expect(defined(answer.cards[0]).key).toBe("wo-1");
  });
});
