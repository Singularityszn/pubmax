import { describe, expect, it } from "vitest";

import { pickPubOfTheWeek } from "@/lib/guides";
import type { HistoricPub } from "@/lib/historic";
import type { CuratedCrawl } from "@/lib/curatedCrawls";
import { openWalks } from "@/lib/openWalks";

function pub(overrides: Partial<HistoricPub> & { name: string }): HistoricPub {
  const slug = overrides.slug ?? overrides.name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  const hook = overrides.hook ?? `${overrides.name} is an old London pub.`;
  const base: HistoricPub = {
    venueId: `venue-${slug}`,
    name: overrides.name,
    slug,
    borough: "Test",
    lat: 51.5,
    lng: 0,
    hook,
    facts: [{ source: "wikipedia", fact: hook, sourceRef: `https://en.wikipedia.org/wiki/${slug}` }],
    era: null,
    listed: null,
    sourced: true,
  };
  return { ...base, ...overrides };
}

const WEEK_MS = 7 * 86_400_000;

describe("pickPubOfTheWeek", () => {
  const pubs = Array.from({ length: 12 }, (_, index) => pub({ name: `Pub ${String(index).padStart(2, "0")}` }));

  it("gives every reader the same pub all week, and moves on the next Monday", () => {
    const monday = pickPubOfTheWeek(pubs, new Date("2026-11-09T08:00:00Z"));
    const sunday = pickPubOfTheWeek(pubs, new Date("2026-11-15T22:00:00Z"));
    const nextMonday = pickPubOfTheWeek(pubs, new Date("2026-11-16T08:00:00Z"));
    expect(monday?.pub.slug).toBe(sunday?.pub.slug);
    expect(nextMonday?.pub.slug).not.toBe(monday?.pub.slug);
    expect(monday?.weekStartsOn).toBe("2026-11-09");
    expect(nextMonday?.weekStartsOn).toBe("2026-11-16");
  });

  it("never picks a pub that is closed, off the map, or without a cited sentence for its hook", () => {
    const passedOver = [
      pub({ name: "Closed Arms", venueStatus: "closed" }),
      pub({ name: "Gone Tavern", venueStatus: "demolished" }),
      pub({ name: "Unmapped Inn", venueId: null }),
      pub({ name: "Uncited Bell", facts: [] }),
      pub({ name: "Blank Hook", hook: " " }),
      pub({
        name: "Label Only",
        hook: "building in United Kingdom",
        facts: [{ source: "wikidata", fact: "building in United Kingdom", sourceRef: "https://en.wikipedia.org/wiki/Label" }],
      }),
      pub({ name: "Old Coaching Inn", hook: "Former coaching inn in the City of London." }),
      pub({ name: "Gone Local", hook: "A former public house in Primrose Hill, London." }),
    ];
    const only = pub({ name: "The Only One" });
    const start = new Date("2026-11-09T08:00:00Z").getTime();
    for (let week = 0; week < 10; week += 1) {
      const pick = pickPubOfTheWeek([...passedOver, only], new Date(start + week * WEEK_MS));
      expect(pick?.pub.slug).toBe("the-only-one");
      expect(pick?.credit).toEqual({
        kind: "cited",
        source: "Wikipedia",
        href: "https://en.wikipedia.org/wiki/the-only-one",
      });
    }
    expect(pickPubOfTheWeek(passedOver, new Date(start))).toBeNull();
  });
});

describe("openWalks", () => {
  const demolished = "venue-t4fgwh";
  const alsoGone = "venue-11sd2zf";
  const walk = (id: string, venueIds: string[]): CuratedCrawl =>
    ({ id, name: id, blurb: "A walk.", crawlStyle: "heritage", venueIds });

  it("leaves a closed pub out of a walk, and drops a walk with fewer than two open pubs", () => {
    const walks = openWalks([
      walk("one-gone", ["venue-a", demolished, "venue-b"]),
      walk("one-left", [demolished, "venue-a", alsoGone]),
      walk("all-open", ["venue-a", "venue-b"]),
    ]);
    expect(walks.map(({ id, venueIds }) => [id, venueIds])).toEqual([
      ["one-gone", ["venue-a", "venue-b"]],
      ["all-open", ["venue-a", "venue-b"]],
    ]);
  });
});
