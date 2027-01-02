import { describe, it, expect } from "vitest";

import {
  buildCrawlIcs,
  escapeIcsText,
  formatIcsUtc,
  defaultCrawlStart,
  type IcsCrawl,
} from "@/lib/icsExport";

// A fixed evening + stamp so every assertion is deterministic (no wall clock).
const START = new Date(Date.UTC(2026, 6, 10, 18, 0, 0)); // 2026-07-10 18:00Z
const NOW = new Date(Date.UTC(2026, 6, 6, 12, 0, 0));

const sample: IcsCrawl = {
  id: "victorian-soho",
  title: "Victorian Soho",
  blurb: "Five Dean Street snugs.",
  stops: [
    { name: "The Nellie Dean", address: "89 Dean St, W1D 3SU" },
    { name: "The Dog & Duck", address: "18 Bateman St, W1D 3AJ" },
  ],
};

describe("escapeIcsText", () => {
  it("escapes backslash, comma, semicolon and newlines per RFC 5545", () => {
    expect(escapeIcsText("a,b;c\\d")).toBe("a\\,b\\;c\\\\d");
    expect(escapeIcsText("line1\nline2")).toBe("line1\\nline2");
    expect(escapeIcsText("crlf\r\nend")).toBe("crlf\\nend");
  });
});

describe("defaultCrawlStart", () => {
  it("rolls to the next day when it is already past 19:00 BST", () => {
    // 2026-07-10 19:00Z = 20:00 BST, already past 19:00 London.
    const from = new Date(Date.UTC(2026, 6, 10, 19, 0, 0));
    const start = defaultCrawlStart(from);
    expect(formatIcsUtc(start)).toBe("20260711T180000Z");
  });

  it("returns tonight at 19:00 GMT (19:00Z) in winter, when London has no DST offset", () => {
    // 2026-01-10 15:00Z = 15:00 GMT (UTC+0), before 19:00 London.
    const from = new Date(Date.UTC(2026, 0, 10, 15, 0, 0));
    const start = defaultCrawlStart(from);
    expect(formatIcsUtc(start)).toBe("20260110T190000Z");
  });

  it("resolves correctly for a visitor whose device timezone is not Europe/London", () => {
    const previousTimezone = process.env.TZ;
    process.env.TZ = "America/New_York";
    try {
      // 19:00Z is 15:00 EDT but 20:00 BST. London has passed 19:00, so the
      // result must be the next London evening, not 19:00 in the device zone.
      const from = new Date(Date.UTC(2026, 6, 10, 19, 0, 0));
      const start = defaultCrawlStart(from);
      expect(formatIcsUtc(start)).toBe("20260711T180000Z");
    } finally {
      if (previousTimezone === undefined) delete process.env.TZ;
      else process.env.TZ = previousTimezone;
    }
  });
});

// RFC 5545 §3.1 unfolding: a CRLF followed by a single space/tab is removed,
// rejoining a folded content line. Assert on unfolded content so line folding
// (an implementation detail) doesn't make substring checks brittle.

describe("buildCrawlIcs", () => {
  const ics = buildCrawlIcs(sample, { start: START, now: NOW });

  it("has a well-formed VCALENDAR/VEVENT envelope with required props", () => {
    expect(ics).toContain("BEGIN:VCALENDAR");
    expect(ics).toContain("VERSION:2.0");
    expect(ics).toContain("PRODID:");
    expect(ics).toContain("BEGIN:VEVENT");
    expect(ics).toContain("END:VEVENT");
    expect(ics).toContain("END:VCALENDAR");
    // Balanced BEGIN/END lines (anchor at line start so DTEND doesn't count).
    const begins = (ics.match(/(^|\r\n)BEGIN:/g) ?? []).length;
    const ends = (ics.match(/(^|\r\n)END:/g) ?? []).length;
    expect(begins).toBe(2);
    expect(ends).toBe(2);
  });

  it("carries DTSTART/DTEND/DTSTAMP in UTC and a stable UID", () => {
    expect(ics).toContain("DTSTART:20260710T180000Z");
    expect(ics).toContain("DTSTAMP:20260706T120000Z");
    // Two 30-min stops => 90 min minimum window ends at 19:30Z.
    expect(ics).toContain("DTEND:20260710T193000Z");
    expect(ics).toContain("UID:crawl-victorian-soho-20260710T180000Z@pubmaxxing");
  });

  it("links back to the latest plan only when given one", () => {
    expect(ics).not.toMatch(/latest plan|\r\nURL:/);
    const url = `https://pubmaxxing.com/invite/${"a1".repeat(16)}`;
    const linked = buildCrawlIcs({ ...sample, url }, { start: START, now: NOW }).replace(/\r\n /g, "");
    expect(linked).toContain(`\r\nURL:${url}\r\n`);
    expect(linked).toContain(`\r\nDESCRIPTION:Check the latest plan: ${url}\\n`);
  });

  it("adds a display reminder inside the event only when requested", () => {
    expect(ics).not.toContain("BEGIN:VALARM");
    const withReminder = buildCrawlIcs(sample, { start: START, now: NOW, reminderMinutes: 60 });
    expect(withReminder).toContain([
      "BEGIN:VALARM",
      "TRIGGER:-PT60M",
      "ACTION:DISPLAY",
      "DESCRIPTION:Victorian Soho",
      "END:VALARM",
      "END:VEVENT",
    ].join("\r\n"));
  });
});
