// The honesty fence for what the harvest turns into rows: a page that does not
// state a thing yields no row, and every row that survives carries provenance
// and passes the same What's-On guard the app serves through.

import { describe, expect, it } from "vitest";

import { parseChainDealDays, parseStatedClock } from "@/lib/harvest/chainDeals";
import {
  isOperatorHost,
  parseStatedOpeningHours,
  pickOperatorUrl,
  registrableLabel,
} from "@/lib/harvest/pubFacts";
import {
  findEventsPageUrl,
  parseVenueEventListings,
  resolveEventDate,
} from "@/lib/harvest/venueEvents";
import { isValidWhatsOnRow, type WhatsOnRow } from "@/lib/whatsOn";
import { defined } from "@/__tests__/helpers/defined";

// The shape Wetherspoon's own Food & drink page publishes its club days in.
const WETHERSPOON_PAGE = `
## Club deals

![a picture](https://example.com/a.png)

### Small plates

Every Monday, 11.30am - 11pm

A selection of small plates at even better prices.

[Find a pub](https://www.jdwetherspoon.com/pub-search/)

### Afternoon deals

Monday-Friday, 2pm - 5pm

A range of pub classics at even better prices.

## Calling all superheroes

All children's meals are served with a drink and fruit option included.
`;

describe("a deal day has to state a weekday and a window", () => {
  it("reads a single-day club with its own window", () => {
    const { deals } = parseChainDealDays(WETHERSPOON_PAGE);
    const small = deals.find((deal) => deal.id === "small-plates");
    expect(small).toBeDefined();
    expect(small!.days).toEqual(["Monday"]);
    expect(small!.startTime).toBe("11:30");
    expect(small!.endTime).toBe("23:00");
    expect(small!.cadenceLabel).toBe("every Monday");
  });

  it("drops a day with no window rather than inventing hours, and says why", () => {
    const { deals, drops } = parseChainDealDays(`
## Steak from £8.99!

Available Monday - Wednesday

Sink your teeth into the juiciest steaks.
`);
    expect(deals).toHaveLength(0);
    expect(drops).toEqual([{ title: "Steak from £8.99!", reason: "no-stated-window" }]);
  });

  it("refuses a bare clock with no meridiem, because which 11 is a guess", () => {
    expect(parseStatedClock("11am")).toBe("11:00");
    expect(parseStatedClock("11pm")).toBe("23:00");
    expect(parseStatedClock("12am")).toBe("00:00");
    expect(parseStatedClock("19:30")).toBe("19:30");
    expect(parseStatedClock("11")).toBeNull();
    expect(parseStatedClock("half past")).toBeNull();
  });
});

describe("every harvested deal row is a valid What's-On row with provenance", () => {
  const observedAt = "2026-08-09T10:00:00.000Z";
  const now = Date.parse("2026-08-09T12:00:00.000Z");

  function rowFor(deal: { title: string; cadenceLabel: string; detail: string | null }): WhatsOnRow {
    return {
      id: "deal-jdw-small-plates-a-pub",
      placeName: "A Pub",
      kind: "deal",
      startsAt: "2026-08-10T11:30:00+01:00",
      endsAt: "2026-08-10T23:00:00+01:00",
      title: `${deal.title} - ${deal.cadenceLabel}`,
      detail: `${deal.detail ?? "See the chain's own page."} Price, dishes and participation may vary per pub.`,
      source: { label: "J D Wetherspoon - Food & drink", url: "https://www.jdwetherspoon.com/food-drink/" },
      observedAt,
      confidence: "listed",
    };
  }

  it("fails the guard the moment provenance is missing", () => {
    const { deals } = parseChainDealDays(WETHERSPOON_PAGE);
    const row = rowFor(defined(deals[0])) as Record<string, unknown>;
    delete row.source;
    expect(isValidWhatsOnRow(row, now)).toBe(false);
  });
});

describe("an event needs a kind, a date and a time", () => {
  const now = Date.parse("2026-08-09T12:00:00.000Z");

  it("refuses a date whose stated weekday matches nothing in the horizon", () => {
    expect(resolveEventDate("Monday 12 September", now)).toEqual({ ok: false, reason: "ambiguous-date" });
  });

  it("emits a listing that states all three, and drops one that misses the time", () => {
    const { events, drops } = parseVenueEventListings(
      `
### Pub quiz night

Thursday 13 August 2026, 8pm

Six rounds, teams of up to six, cash prize for the winners.

### Live music: The Wanderers

Friday 14 August 2026

An evening of folk from a much-loved local band playing their own songs.
`,
      now,
    );
    expect(events).toHaveLength(1);
    expect(defined(events[0]).kind).toBe("quiz");
    expect(defined(events[0]).startClock).toBe("20:00");
    expect(drops).toEqual([{ title: "Live music: The Wanderers", reason: "no-time" }]);
  });

  it("follows the site's own what's-on link and refuses another host", () => {
    const markdown = `
[Home](/) [What's On](/whats-on/) [Book](https://opentable.com/x)
`;
    expect(findEventsPageUrl(markdown, "https://thepub.co.uk/")).toBe("https://thepub.co.uk/whats-on/");
    expect(findEventsPageUrl(`[Events](https://elsewhere.com/events)`, "https://thepub.co.uk/")).toBeNull();
  });
});

describe("pub facts are only what the operator page states", () => {
  it("reads the days a page mentions and leaves the rest absent", () => {
    const { hours, statedDays } = parseStatedOpeningHours(`
We Are Open

Sunday12pm to 11pm

Monday - Thursday: 11am - 11pm
`);
    expect(statedDays).toEqual(["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday"]);
    expect(hours[0]).toEqual([{ opens: "12:00", closes: "23:00" }]);
    expect(hours[1]).toEqual([{ opens: "11:00", closes: "23:00" }]);
    // Friday and Saturday were never mentioned, so they stay unknown.
    expect(hours[5]).toBeUndefined();
    expect(hours[6]).toBeUndefined();
  });

  it("takes nothing from prose that merely names a day", () => {
    const { statedDays } = parseStatedOpeningHours(
      "Our roasts are served every Sunday from midday and they sell out fast, so book ahead.",
    );
    expect(statedDays).toEqual([]);
  });

  it("picks the venue's own site and refuses a directory listing", () => {
    const results = [
      { url: "https://www.tripadvisor.co.uk/Restaurant_Review-arnos-arms" },
      { url: "https://www.arnosarms.co.uk/" },
    ];
    expect(pickOperatorUrl(results, "Arnos Arms")).toBe("https://www.arnosarms.co.uk/");
    expect(isOperatorHost("https://www.tripadvisor.co.uk/x")).toBe(false);
    expect(isOperatorHost("https://www.facebook.com/x")).toBe(false);
  });

  it("refuses a directory that puts the pub's name in a subdomain", () => {
    expect(
      pickOperatorUrl([{ url: "https://bexleyheath-working-mens-club.wheree.com/" }], "Bexleyheath Working Mens Club"),
    ).toBeNull();
    expect(registrableLabel("bexleyheath-working-mens-club.wheree.com")).toBe("wheree");
    expect(registrableLabel("www.thebohemia.co.uk")).toBe("thebohemia");
  });

  it("refuses a match made only on a generic trade word", () => {
    // "club" is in the venue's name and in ciuclub.co.uk, and means nothing.
    expect(
      pickOperatorUrl([{ url: "https://www.ciuclub.co.uk/BRANCHDB/155.html" }], "Finchley United Services Club Ltd"),
    ).toBeNull();
  });
});
