import { describe, expect, it } from "vitest";

import {
  buildWhatsOnAnswer,
  detectWhatsOnIntent,
  rowsForWhatsOnQuery,
} from "@/lib/concierge/whatsOn";
import { timedOffers } from "@/lib/ask/timedOffers.server";
import type { WhatsOnRow } from "@/lib/whatsOn";

function row(over: Partial<WhatsOnRow>): WhatsOnRow {
  return {
    id: "r1",
    placeName: "The Test Tavern, Soho",
    kind: "quiz",
    startsAt: "2026-07-14T19:30:00+01:00", // Tuesday, London
    title: "Pub quiz — Tuesdays",
    source: { label: "Question One", url: "https://questionone.com/x" },
    observedAt: "2026-07-11T20:00:00.000Z",
    confidence: "listed",
    ...over,
  };
}

describe("detectWhatsOnIntent", () => {
  it("extracts a named weekday as a time window", () => {
    expect(detectWhatsOnIntent("quiz on Thursday in Camden")).toMatchObject({
      kind: "quiz",
      window: "weekday",
      weekday: 4,
      area: "Camden",
    });
  });
});

describe("rowsForWhatsOnQuery", () => {
  const ask = (text: string, rows: WhatsOnRow[], now: string) =>
    rowsForWhatsOnQuery(rows, detectWhatsOnIntent(text)!, Date.parse(now)).map((r) => r.id);

  it("keeps only rows whose place text mentions the area", () => {
    const rows = [
      row({ id: "a", placeName: "The Test Tavern, Soho" }),
      row({ id: "b", placeName: "Riverside Arms, Chelsea" }),
      row({ id: "c", placeName: "Corner House", detail: "Quiz night · SW3 Chelsea" }),
    ];
    expect(ask("quiz in Chelsea", rows, "2026-07-14T10:00:00Z")).toEqual(["b", "c"]);
    expect(ask("quiz in Shoreditch", rows, "2026-07-14T10:00:00Z")).toEqual([]);
  });

  const DAYS = ["2026-10-08", "2026-10-09", "2026-10-10", "2026-10-11", "2026-10-12", "2026-10-16", "2026-10-17", "2026-10-23"];
  const listings = [
    ...DAYS.map((day) => row({ id: day.slice(5), startsAt: `${day}T20:00:00+01:00` })),
    row({ id: "no-day", startsAt: undefined }),
  ];
  const thursday = "2026-10-08T12:00:00Z";
  const saturday1am = "2026-10-10T00:00:00Z";
  it("keeps the small hours with the night that started the weekend", () => {
    const rows = ["2026-10-09", "2026-10-12"].map(day => row({ id: day, startsAt: day + "T01:00:00+01:00" }));
    expect(ask("quiz this weekend", rows, thursday)).toEqual(["2026-10-12"]);
  });

  it.each([
    ["quiz tonight", thursday, ["10-08"]],
    ["quiz today", thursday, ["10-08"]],
    ["quiz tomorrow", thursday, ["10-09"]],
    ["any quizzes tomorrow night?", thursday, ["10-09"]],
    ["quiz on Friday", thursday, ["10-09"]],
    ["quiz on Thursday", thursday, ["10-08"]],
    ["quiz this weekend", thursday, ["10-09", "10-10", "10-11"]],
    ["quiz at the weekend", "2026-10-11T12:00:00Z", ["10-09", "10-10", "10-11"]],
    ["quiz next weekend", thursday, ["10-16", "10-17"]],
    ["quiz tonight", saturday1am, ["10-09"]],
    ["quiz tomorrow", saturday1am, ["10-10"]],
    ["quiz this weekend", saturday1am, ["10-09", "10-10", "10-11"]],
  ])("%s, asked at %s, gives only the days it names", (text, now, days) => {
    const got = ask(text, listings, now);
    expect(text.includes("tonight") ? got.filter((id) => id !== "no-day") : got).toEqual(days);
  });
});

describe("timed offers", () => {
  it("uses the same night as the listings for tomorrow after midnight", () => {
    const query = "deals tomorrow at 6pm";
    const now = Date.parse("2026-10-10T00:00:00Z");
    const result = timedOffers(query, detectWhatsOnIntent(query)!, { cityId: "london", query, now });
    expect(result?.data).toMatchObject({ dates: ["2026-10-10"] });
    expect(result?.answerHint).toContain("Sat 10 Oct");
  });

  const wednesday = Date.parse("2026-12-30T12:00:00Z");
  it.each([
    ["deals at 6pm", ["2026-12-30"]],
    ["deals tomorrow at 6pm", ["2026-12-31"]],
    ["deals this weekend at 6pm", ["2027-01-01", "2027-01-02", "2027-01-03"]],
    ["deals next weekend at 6pm", []],
  ])("%s checks only the days it names", (query, dates) => {
    const result = timedOffers(query, detectWhatsOnIntent(query)!, { cityId: "london", query, now: wednesday });
    expect(result?.data).toMatchObject({ dates });
  });

  it.each([
    ["deals tonight at 1am", "2026-12-29T21:00:00Z", "2026-12-30"],
    ["deals at 1am", "2026-12-29T21:00:00Z", "2026-12-30"],
    ["deals tonight at 1am", "2026-12-30T00:30:00Z", "2026-12-30"],
    ["deals today at 1am", "2026-12-29T21:00:00Z", "2026-12-29"],
  ])("%s asked at %s checks %s", (query, asked, date) => {
    const result = timedOffers(query, detectWhatsOnIntent(query)!, { cityId: "london", query, now: Date.parse(asked) });
    expect(result?.data).toMatchObject({ dates: [date] });
  });
});

describe("buildWhatsOnAnswer", () => {
  it("grounds matched rows into provenance-carrying DTOs", () => {
    const answer = buildWhatsOnAnswer({ kind: "quiz", area: "Soho" }, [
      row({ id: "q1", priceGbp: 2, detail: "Every Tuesday" }),
    ]);
    expect(answer.mode).toBe("whats-on");
    expect(answer.count).toBe(1);
    expect(answer.listings[0]).toMatchObject({
      kind: "quiz",
      venue: "The Test Tavern, Soho",
      priceGbp: 2,
      source: { label: "Question One", url: "https://questionone.com/x" },
    });
    expect(answer.message).toContain("sourced");
    expect(answer.message).toContain("Soho");
  });

  it("refuses honestly when no rows match — never invents", () => {
    const answer = buildWhatsOnAnswer({ kind: "quiz", area: "Shoreditch", window: "tonight" }, []);
    expect(answer.count).toBe(0);
    expect(answer.listings).toEqual([]);
    expect(answer.message).toMatch(/no sourced/i);
    expect(answer.message).toContain("Shoreditch");
    expect(answer.message).toContain("listings I can check");
  });
});
