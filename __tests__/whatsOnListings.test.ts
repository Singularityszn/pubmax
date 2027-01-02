import { describe, expect, it } from "vitest";

import { vibesCardDay, vibesDay } from "@/lib/vibes";
import { preferDurableWhatsOn } from "@/lib/whatsOnListings";
import type { WhatsOnRow } from "@/lib/whatsOn";
import { defined } from "@/__tests__/helpers/defined";
import { vibesListingDisplayTitle } from "@/lib/vibesListingPresentation";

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
    const dayBefore = current - 86_400_000;
    expect(vibesDay(midnight, dayBefore).label).toBe("Tomorrow");
    expect(vibesCardDay(midnight, dayBefore)).toBe(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", weekday: "short", day: "numeric", month: "short" }).format(new Date(midnight)));
    expect(vibesDay(midnight, Date.parse(midnight)).label).toBe("Tonight");
    expect(vibesDay(atEnd, Date.parse(midnight)).label).toBe("Tomorrow");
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
    expect(vibesListingDisplayTitle("Pub quiz \u2014 Tuesdays 7:30pm", at)).toBe("Pub quiz");
    expect(vibesListingDisplayTitle("Jazz \u2014 The Late Set", at)).toBe("Jazz - The Late Set");
    expect(vibesListingDisplayTitle("New Order - Blue Monday 88", at)).toBe("New Order - Blue Monday 88");
    expect(vibesListingDisplayTitle("9th December: Quiz night", "2026-12-09")).toBe("Quiz night");
  });
  it("prefers a fresher durable row over the bundled twin", () => {
    const bundled = [row({ observedAt: "2026-08-22T04:38:00.000Z", title: "Stale jazz" })];
    const durable = [row({ observedAt: "2026-08-24T10:00:00.000Z", title: "Tonight jazz" })];
    const served = preferDurableWhatsOn(durable, bundled, NOW);
    expect(served).toHaveLength(1);
    expect(defined(served[0]).title).toBe("Tonight jazz");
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
