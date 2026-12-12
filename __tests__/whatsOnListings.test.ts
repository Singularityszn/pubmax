import { describe, expect, it } from "vitest";

import { vibesDay } from "@/lib/vibes";
import { filterTonightPubSurfaceRows } from "@/lib/tonightOutListings";
import { preferDurableWhatsOn } from "@/lib/whatsOnListings";
import type { WhatsOnRow } from "@/lib/whatsOn";
import { defined } from "@/__tests__/helpers/defined";
import { isVibesListingForTonight, vibesListingDisplayTitle, vibesListingPriority } from "@/lib/vibesListingPresentation";

const NOW = Date.parse("2026-08-24T20:00:00.000Z");

function row(over: Partial<WhatsOnRow> = {}): WhatsOnRow {
  return {
    id: "event-1",
    placeName: "Jazz Cafe",
    kind: "event",
    startsAt: "2026-08-24T19:00:00.000Z",
    endsAt: "2026-08-24T22:00:00.000Z",
    title: "Live jazz",
    source: { label: "Ticketmaster", url: "https://www.ticketmaster.co.uk/event/1" },
    observedAt: "2026-08-24T10:00:00.000Z",
    confidence: "listed",
    sourceId: "tm-1",
    ...over,
  };
}

describe("preferDurableWhatsOn", () => {
  it("keeps a known live interval but does not claim a point event is still on", () => {
    const live = row({ id: "live", venueId: "venue-live" });
    const unknown = row({ id: "unknown", venueId: "venue-unknown", endsAt: undefined });
    expect(filterTonightPubSurfaceRows([live, unknown], NOW).map((item) => item.id)).toEqual(["live"]);
    expect(filterTonightPubSurfaceRows([unknown], Date.parse("2026-08-24T18:00:00Z"))).toHaveLength(1);
  });

  it("keeps only evening starts and removes child genres from Vibes", () => {
    expect(isVibesListingForTonight(row({ startsAt: "2026-08-24T15:59:00.000Z" }))).toBe(false);
    expect(isVibesListingForTonight(row({ startsAt: "2026-08-24T16:00:00.000Z" }))).toBe(true);
    expect(isVibesListingForTonight(row({ startsAt: "2026-08-24T23:30:00.000Z" }))).toBe(true);
    expect(isVibesListingForTonight(row({ startsAt: "2026-08-25T02:59:00.000Z" }))).toBe(true);
    expect(isVibesListingForTonight(row({ startsAt: "2026-08-25T03:00:00.000Z" }))).toBe(false);
    expect(isVibesListingForTonight(row({ detail: "Arts & Theatre / Children's Theatre" }))).toBe(false);
    expect(isVibesListingForTonight(row({ title: "Children's Show", detail: "Theatre", startsAt: "2026-08-24T16:00:00.000Z" }))).toBe(true);
  });

  it.each([
    ["2026-12-11T20:00:00Z", "2026-12-12T00:30:00Z", "2026-12-12T03:59:00Z", "2026-12-12T04:00:00Z"],
    ["2026-07-10T19:00:00Z", "2026-07-10T23:30:00Z", "2026-07-11T02:59:00Z", "2026-07-11T03:00:00Z"],
    ["2026-03-28T20:00:00Z", "2026-03-29T00:30:00Z", "2026-03-29T02:59:00Z", "2026-03-29T03:00:00Z"],
    ["2026-10-24T19:00:00Z", "2026-10-24T23:30:00Z", "2026-10-25T03:59:00Z", "2026-10-25T04:00:00Z"],
  ])("groups events by the London service day across clock changes", (now, midnight, beforeEnd, atEnd) => {
    const current = Date.parse(now);
    expect(vibesDay(midnight, current)).toEqual({ label: "Tonight", weekday: new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", weekday: "long" }).format(new Date(now)) });
    expect(vibesDay(beforeEnd, current).label).toBe("Tonight");
    expect(vibesDay(atEnd, current).label).toBe("Tomorrow");
    expect(vibesDay(midnight, Date.parse(midnight)).label).toBe("Tonight");
    expect(vibesDay(atEnd, Date.parse(midnight)).label).toBe("Tomorrow");
  });

  it("ranks pub quizzes, music and sport ahead of other venues and general events", () => {
    expect(vibesListingPriority(row({ kind: "quiz", venueId: "pub-1" }))).toBeLessThan(vibesListingPriority(row({ kind: "event", venueId: "venue-1" })));
    expect(vibesListingPriority(row({ kind: "event", venueId: "venue-1" }))).toBeLessThan(vibesListingPriority(row({ kind: "event" })));
  });

  it("removes only an occurrence's matching date prefix from its display title", () => {
    const at = "2026-12-09T17:45:00Z";
    const title = "Wednesday 9th December: Slovan Bratislava vs Shakhtar";
    expect(vibesListingDisplayTitle(title, at)).toBe("Slovan Bratislava vs Shakhtar");
    expect(vibesListingDisplayTitle("Wed - Quiz night", at)).toBe("Quiz night");
    expect(vibesListingDisplayTitle("9 Dec: Quiz night", at)).toBe("Quiz night");
    expect(vibesListingDisplayTitle("Tuesday 9th December: Quiz night", at)).toBe("Tuesday 9th December: Quiz night");
    expect(vibesListingDisplayTitle("Wednesday 10th December: Quiz night", at)).toBe("Wednesday 10th December: Quiz night");
    expect(vibesListingDisplayTitle("Wednesday Club", at)).toBe("Wednesday Club");
    expect(vibesListingDisplayTitle("9th December: Quiz night", "2026-12-09")).toBe("Quiz night");
  });
  it("prefers a fresher durable row over the bundled twin", () => {
    const bundled = [row({ observedAt: "2026-08-22T04:38:00.000Z", title: "Stale jazz" })];
    const durable = [row({ observedAt: "2026-08-24T10:00:00.000Z", title: "Tonight jazz" })];
    const served = preferDurableWhatsOn(durable, bundled, NOW);
    expect(served).toHaveLength(1);
    expect(defined(served[0]).title).toBe("Tonight jazz");
  });

  it("prefers durable rows regardless of confidence or observed time", () => {
    const bundled = [
      row({
        confidence: "confirmed",
        observedAt: "2026-08-24T19:00:00.000Z",
        title: "Bundled confirmation",
      }),
    ];
    const durable = [
      row({
        confidence: "listed",
        observedAt: "2026-08-24T10:00:00.000Z",
        title: "Durable listing",
      }),
    ];
    expect(defined(preferDurableWhatsOn(durable, bundled, NOW)[0]).title).toBe("Durable listing");
  });

  it("merges durable and bundled rows when source labels differ only by whitespace", () => {
    const bundled = [
      row({
        source: { label: " Ticketmaster ", url: "https://www.ticketmaster.co.uk/event/1" },
        title: "Bundled title",
      }),
    ];
    const durable = [row({ title: "Durable title" })];
    const served = preferDurableWhatsOn(durable, bundled, NOW);
    expect(served).toHaveLength(1);
    expect(defined(served[0]).title).toBe("Durable title");
  });

  it("fills only a missing durable venueId from its bundled source twin", () => {
    const bundled = [
      row({ venueId: "venue-confirmed", confidence: "confirmed", title: "Bundled title" }),
    ];
    const durable = [row({ title: "Durable title" })];
    const served = preferDurableWhatsOn(durable, bundled, NOW);
    expect(served).toHaveLength(1);
    expect(served[0]).toMatchObject({ title: "Durable title", venueId: "venue-confirmed" });
  });

  it("falls back to bundled rows when the durable set is empty", () => {
    const bundled = [row({ id: "quiz-1", kind: "quiz", title: "Pub quiz" })];
    const served = preferDurableWhatsOn([], bundled, NOW);
    expect(served.map((item) => item.id)).toEqual(["quiz-1"]);
  });

  it("never serves an expired durable row, even when bundled is empty", () => {
    const expired = row({
      id: "past-gig",
      startsAt: "2026-08-22T19:00:00.000Z",
      endsAt: "2026-08-22T22:00:00.000Z",
    });
    expect(preferDurableWhatsOn([expired], [], NOW)).toEqual([]);
  });

  it("keeps a live durable event beside a bundled quiz", () => {
    const bundled = [row({ id: "quiz-1", kind: "quiz", sourceId: "q1", title: "Quiz" })];
    const durable = [row({ id: "event-2", sourceId: "tm-2", title: "Comedy" })];
    const served = preferDurableWhatsOn(durable, bundled, NOW);
    expect(served.map((item) => item.id).sort()).toEqual(["event-2", "quiz-1"]);
  });

});
