import { describe, expect, it } from "vitest";

import {
  nearAnswerReadyProps,
  nearVenueOpenedProps,
} from "@/lib/nearAnalytics";
import { sanitizeEvent } from "@/lib/analyticsEvents";

describe("near answer analytics", () => {
  it("keeps answer and open events free of venue identity and location", () => {
    expect(sanitizeEvent("near_answer_ready", {
      ...nearAnswerReadyProps("picked-area", 5),
      venueId: "venue-private",
      latitude: 51.5,
      patch: "soho",
    })).toEqual({
      name: "near_answer_ready",
      props: { source: "picked-area", resultBand: "4+" },
    });
    expect(sanitizeEvent("near_venue_opened", {
      ...nearVenueOpenedProps("default-area", 2),
      venueName: "Private pub",
      price: 4.5,
      coordinates: "51.5,-0.1",
    })).toEqual({
      name: "near_venue_opened",
      props: { source: "default-area", positionBand: "2-3" },
    });
  });
});
