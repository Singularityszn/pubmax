import { describe, expect, it } from "vitest";

import {
  ANALYTICS_EVENTS,
  LATE_FOOD_CONFIDENCES,
  LATE_FOOD_RESULT_BANDS,
  LOOP_MOMENT_EVENTS,
  RECAP_VISIBILITIES,
  WEEKLY_MEANINGFUL_CORE_ACTIONS,
  sanitizeEvent,
} from "@/lib/analyticsEvents";
import {
  BRIEFING_ARRIVAL_PARAM,
  BRIEFING_ARRIVAL_VALUE,
  BRIEFING_PUSH_URL,
  arrivedFromBriefingPush,
} from "@/lib/briefingArrival";
import { MAX_LATE_FOOD_HANDOFFS, type LateFoodConfidence } from "@/lib/lateFood";

describe("the four loop moments are registered", () => {
  it("carries all six names #252 asked for and nothing more per moment", () => {
    expect(ANALYTICS_EVENTS.late_food_viewed).toEqual(["resultBand"]);
    expect(ANALYTICS_EVENTS.late_food_added).toEqual(["confidence"]);
    expect(ANALYTICS_EVENTS.briefing_viewed).toEqual(["personalized", "muted"]);
    expect(ANALYTICS_EVENTS.briefing_opened).toEqual([]);
    expect(ANALYTICS_EVENTS.voice_started).toEqual([]);
    expect(ANALYTICS_EVENTS.recap_viewed).toEqual(["visibility"]);
  });

  it("bands the food shortlist only as far as the served cap allows", () => {
    // MAX_LATE_FOOD_HANDOFFS caps a served shortlist at three, so a third band
    // would register a value nothing can ever send.
    expect(LATE_FOOD_RESULT_BANDS).toEqual(["0", `1-${MAX_LATE_FOOD_HANDOFFS}`]);
  });

  it("mirrors the late-food confidence vocabulary exactly", () => {
    const recorded: Record<LateFoodConfidence, true> = { high: true, medium: true, low: true };
    expect([...LATE_FOOD_CONFIDENCES]).toEqual(Object.keys(recorded));
  });

  it("names only the two published recap visibilities", () => {
    expect(RECAP_VISIBILITIES).toEqual(["public", "unlisted"]);
  });
});

describe("what the sanitizer lets out of the device", () => {
  it("keeps the food band and drops everything that names a place", () => {
    for (const resultBand of LATE_FOOD_RESULT_BANDS) {
      expect(
        sanitizeEvent("late_food_viewed", {
          resultBand,
          venueId: "venue-1",
          terminalId: "kebab-1",
          area: "clapham-high-street",
          latitude: 51.46,
          longitude: -0.13,
        }),
      ).toEqual({ name: "late_food_viewed", props: { resultBand } });
    }
  });

  it("keeps the chosen ending's confidence and drops the terminal itself", () => {
    for (const confidence of LATE_FOOD_CONFIDENCES) {
      expect(
        sanitizeEvent("late_food_added", {
          confidence,
          optionId: "kebab-1",
          name: "The Late Grill",
          sourceUrl: "https://example.test/menu",
          handle: "night_owl",
        }),
      ).toEqual({ name: "late_food_added", props: { confidence } });
    }
  });

  it("keeps the brief's two booleans and never which area or topic is muted", () => {
    expect(
      sanitizeEvent("briefing_viewed", {
        personalized: true,
        muted: true,
        mutedAreas: "clapham",
        mutedTopics: "quiz",
        handle: "night_owl",
      }),
    ).toEqual({ name: "briefing_viewed", props: { personalized: true, muted: true } });
  });

  it("keeps the two propless moments as bare names", () => {
    expect(sanitizeEvent("briefing_opened", { source: "push", handle: "x" }))
      .toEqual({ name: "briefing_opened", props: {} });
    expect(sanitizeEvent("voice_started", { seconds: 42, palId: "pal-1" }))
      .toEqual({ name: "voice_started", props: {} });
  });

  it("keeps a recap's visibility and drops the story it was about", () => {
    for (const visibility of RECAP_VISIBILITIES) {
      expect(
        sanitizeEvent("recap_viewed", {
          visibility,
          storyId: "3f8f2a1e-0000-4000-8000-000000000000",
          title: "A big one in Clapham",
          venueId: "venue-1",
        }),
      ).toEqual({ name: "recap_viewed", props: { visibility } });
    }
  });

  it("fails closed on a missing or invented value", () => {
    expect(sanitizeEvent("late_food_viewed", {})).toBeNull();
    // "4+" is a Near band; a food shortlist can never reach it.
    expect(sanitizeEvent("late_food_viewed", { resultBand: "4+" })).toBeNull();
    expect(sanitizeEvent("late_food_added", {})).toBeNull();
    // A saved snapshot may say "unknown"; that is not a late-food read.
    expect(sanitizeEvent("late_food_added", { confidence: "unknown" })).toBeNull();
    expect(sanitizeEvent("briefing_viewed", { personalized: true })).toBeNull();
    expect(sanitizeEvent("briefing_viewed", { personalized: "yes", muted: false })).toBeNull();
    expect(sanitizeEvent("recap_viewed", {})).toBeNull();
    // A private recap is `memory_reviewed`, and may not arrive under this name.
    expect(sanitizeEvent("recap_viewed", { visibility: "private" })).toBeNull();
  });
});

describe("what the roll-up may count", () => {
  it("names the six moments once, in the registry", () => {
    expect([...LOOP_MOMENT_EVENTS]).toEqual([
      "late_food_viewed",
      "late_food_added",
      "briefing_viewed",
      "briefing_opened",
      "voice_started",
      "recap_viewed",
    ]);
  });

  it("keeps every loop moment out of Weekly Meaningful core actions", () => {
    // Five of the six are impressions, and the roll-up counts value TAKEN. The
    // sixth is an action whose night is already in the roll-up as
    // `plan_completed`, so folding it in would count one night twice.
    for (const event of LOOP_MOMENT_EVENTS) {
      expect(
        (WEEKLY_MEANINGFUL_CORE_ACTIONS as readonly string[]).includes(event),
        `${event} may not be a Weekly Meaningful core action`,
      ).toBe(false);
    }
  });

  it("refuses a loop moment sent as a roll-up action", () => {
    for (const event of LOOP_MOMENT_EVENTS) {
      expect(sanitizeEvent("meaningful_core_action", { action: event })).toBeNull();
    }
  });
});

describe("the briefing arrival marker", () => {
  it("is one fixed key and one fixed value, carried by the push URL", () => {
    expect(BRIEFING_PUSH_URL).toBe(`/today?${BRIEFING_ARRIVAL_PARAM}=${BRIEFING_ARRIVAL_VALUE}`);
    expect(arrivedFromBriefingPush(`?${BRIEFING_ARRIVAL_PARAM}=${BRIEFING_ARRIVAL_VALUE}`)).toBe(true);
    expect(arrivedFromBriefingPush("?from=brief&occasion=quiz")).toBe(true);
  });

  it("reads any other arrival as an ordinary one", () => {
    expect(arrivedFromBriefingPush("")).toBe(false);
    expect(arrivedFromBriefingPush(null)).toBe(false);
    expect(arrivedFromBriefingPush("?from=poster")).toBe(false);
    expect(arrivedFromBriefingPush("?occasion=quiz")).toBe(false);
  });
});
