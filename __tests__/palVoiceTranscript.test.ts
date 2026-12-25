import { describe, expect, it } from "vitest";

import {
  correctPalVoiceLine,
  palNightStopsFrom,
  palVoiceLine,
  tentativeUserTranscriptFrom,
} from "@/lib/palVoiceTranscript";

describe("the voice transcript", () => {
  it("corrects the newest matching Pal line and removes one cut to nothing", () => {
    const lines = [palVoiceLine("pal", "Long answer"), palVoiceLine("you", "Long answer"), palVoiceLine("pal", "Long answer")];
    const corrected = correctPalVoiceLine(lines, "Long answer", "Long");
    expect(corrected.map((line) => line.text)).toEqual(["Long answer", "Long answer", "Long"]);
    expect(correctPalVoiceLine(lines, "Long answer", "").map((line) => line.speaker)).toEqual(["pal", "you"]);
    expect(correctPalVoiceLine(lines, "Something else", "x")).toEqual(lines);
  });

  it("reads the tentative transcript and nothing else from the raw event", () => {
    expect(tentativeUserTranscriptFrom({
      type: "tentative_user_transcript",
      tentative_user_transcription_event: { user_transcript: " cheap pints " },
    })).toBe("cheap pints");
    expect(tentativeUserTranscriptFrom({ type: "ping" })).toBeNull();
    expect(tentativeUserTranscriptFrom(null)).toBeNull();
    expect(tentativeUserTranscriptFrom({ type: "tentative_user_transcript" })).toBeNull();
  });
});

// One table for every line the voice panel can act on, so a rule change is
// read against all the others at once. Each row: the line, what it means with
// a night on, and what it means with no night on.

describe("the next stop of a night", () => {
  it("reads only well-formed stops from a plan body", () => {
    expect(palNightStopsFrom(null)).toEqual([]);
    expect(palNightStopsFrom({ stops: "x" })).toEqual([]);
    expect(palNightStopsFrom({ stops: [{ venueId: "v1", venueName: "One", position: 0 }, { venueId: 2 }, null] }))
      .toEqual([{ venueId: "v1", venueName: "One" }]);
  });
});
