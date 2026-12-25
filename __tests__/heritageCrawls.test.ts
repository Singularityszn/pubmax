import { describe, expect, it } from "vitest";

import { buildHeritageCrawls } from "@/lib/heritageCrawls";
import type { HistoricPub } from "@/lib/historic";

// Minimal HistoricPub factory — every field the builder reads, sane defaults.
function pub(overrides: Partial<HistoricPub> & { name: string }): HistoricPub {
  const slug = overrides.slug ?? overrides.name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  const base: HistoricPub = {
    venueId: `venue-${slug}`,
    name: overrides.name,
    slug,
    borough: "Test",
    lat: 51.5,
    lng: 0,
    hook: "",
    facts: [],
    era: null,
    listed: null,
    sourced: true,
  };
  return { ...base, ...overrides };
}

function fact(text: string) {
  return { source: "wikipedia" as const, fact: text, sourceRef: "https://en.wikipedia.org/wiki/Test" };
}

// A fixture engineered so all three themes qualify (>= 3 routable stops each),
// with a couple of deliberately unroutable rows that must be excluded.
const FIXTURE: HistoricPub[] = [
  // Oldest + riverside (wharf in hook) + listed II*
  pub({ name: "Old Wharf Tavern", era: "1520", listed: "II*", lng: -0.05, hook: "An old wharf-side tavern." }),
  // Oldest + listed I
  pub({ name: "Ancient Inn", era: "17th century", listed: "I", lng: -0.12 }),
  // Oldest only (Grade II is NOT highly listed → excluded from listed theme)
  pub({ name: "Georgian Arms", era: "1700", listed: "II", lng: -0.2 }),
  // Oldest only
  pub({ name: "Victorian Vaults", era: "1850", listed: null, lng: -0.15 }),
  // Oldest + listed II* (newest of the dated set)
  pub({ name: "Blackfriar House", era: "1875", listed: "II*", lng: -0.1 }),
  // Riverside only (Thames in a fact), westmost
  pub({ name: "Thames Boozer", era: null, listed: null, lng: -0.25, facts: [fact("On the Thames foreshore.")] }),
  // Riverside only (quay in a fact), eastmost
  pub({ name: "Quay House", era: null, listed: null, lng: -0.03, facts: [fact("Beside the old quay.")] }),
  // Nothing: no era, no keyword, not highly listed
  pub({ name: "Modern Bar", era: null, listed: null, lng: 0.1 }),
  // Unroutable: has era but NO coords → must be excluded from every theme
  pub({ name: "Ghost Alehouse", era: "1600", listed: "II*", lat: null, lng: null, hook: "A riverside wharf pub." }),
  // Unroutable: riverside + era but NO venueId → excluded
  pub({ name: "Nameless Wharf", venueId: null, era: "1400", lng: -0.3, hook: "A wharf tavern." }),
];

const coordsById = new Map(FIXTURE.map((p) => [p.venueId, { lat: p.lat, lng: p.lng }]));
const realVenueIds = new Set(FIXTURE.filter((p) => p.venueId).map((p) => p.venueId));

describe("buildHeritageCrawls", () => {
  const crawls = buildHeritageCrawls(FIXTURE);

  it("only ever emits real venueIds with real coordinates", () => {
    for (const crawl of crawls) {
      expect(crawl.venueIds.length).toBeGreaterThanOrEqual(3);
      for (const id of crawl.venueIds) {
        expect(realVenueIds.has(id)).toBe(true);
        const coords = coordsById.get(id);
        expect(coords?.lat).not.toBeNull();
        expect(coords?.lng).not.toBeNull();
      }
    }
  });

  it("is deterministic — input order does not change the output", () => {
    const again = buildHeritageCrawls(FIXTURE);
    expect(again).toEqual(crawls);
    // A shuffled (reversed) input must produce byte-identical crawls.
    const shuffled = buildHeritageCrawls([...FIXTURE].reverse());
    expect(shuffled).toEqual(crawls);
  });
});

// The era→year parsing that ordered the crawls above now lives in the shared
// eraStartYear helper (lib/historicFilter).
