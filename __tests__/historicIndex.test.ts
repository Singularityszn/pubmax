import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import type { HistoricPub } from "@/lib/historic";

// The generator is a plain .mjs build script (no .d.ts, matching the repo's
// other scripts/*.mjs); import it with types suppressed rather than shipping a
// stub declaration. Same pattern as the other .mjs-in-test imports.
import {
  buildHistoricIndex,
  buildHistoricPublication,
  buildVenueIdIndex,
  slugify,
  generate,
  titleCase,
  VENUE_ID_BY_CACHE_KEY,
  // @ts-expect-error -- untyped .mjs module (resolves fine at runtime under vitest)
} from "../scripts/build_historic_index.mjs";
import { defined } from "@/__tests__/helpers/defined";

// A tiny, self-contained fixture — deliberately NOT the committed dataset, so
// these assertions can never drift with the real data.
const FIXTURE_CACHE = {
  // Matched to a venue row; has BOTH a century and a year → earliest (century)
  // wins for `era`.
  "the old bell": [
    { source: "seed", fact: "A tavern here since the 15th century.", sourceRef: "https://ex/1" },
    { source: "wikipedia", fact: "The Old Bell is a Grade II* listed pub rebuilt in 1670.", sourceRef: "https://ex/2" },
  ],
  // Matched; no year/century → era null.
  "the new inn": [
    { source: "osm", fact: "A Grade II listed coaching inn on the green.", sourceRef: "https://ex/3" },
  ],
  "the bell": [{ source: "wikipedia", fact: "Established 1720, a fine old house." }],
  "the bell!": [{ source: "seed", fact: "No dates on record here at all." }],
};

const FIXTURE_DATASET = [
  {
    pub_name: "The Old Bell",
    address: "1 High Street, London, EC4",
    latitude: 51.5,
    longitude: -0.1,
    primary_borough: "Camden",
  },
  {
    pub_name: "The New Inn",
    address: "9 Green Lane, London, E8",
    latitude: 51.55,
    longitude: -0.05,
    primary_borough: "Hackney",
  },
];

const FIXTURE_REGISTRY = {
  datasets: [
    { id: "historic_pubs", stamp: { kind: "literal", value: "2026-10-16T00:00:00Z" } },
    { id: "other", stamp: { kind: "literal", value: "2026-09-01T00:00:00Z" } },
  ],
};

function byName(records: HistoricPub[], name: string): HistoricPub {
  const found = records.find((r) => r.name === name);
  if (!found) throw new Error(`no historic record named ${name}`);
  return found;
}

describe("venue status — curated closed and demolished pubs", () => {
  it("emits venueStatus only for named cache keys", () => {
    const cache = {
      "the colony room": [{ source: "seed", fact: "A Soho members' club." }],
      "the black cap": [{ source: "seed", fact: "A Camden landmark." }],
      "the sir george robey": [{ source: "seed", fact: "A Finsbury Park pub." }],
      "the old bell": [{ source: "seed", fact: "Still trading." }],
    };
    const records: HistoricPub[] = buildHistoricIndex({
      heritageCache: Object.fromEntries(Object.entries(cache).map(([name, facts]) => [name,
        facts.map((fact) => ({ ...fact, address: "1 High Street" })),
      ])),
      dataset: Object.keys(cache).map((name) => ({
        ...FIXTURE_DATASET[0], pub_name: titleCase(name), address: "1 High Street",
      })),
    });
    expect(byName(records, "The Colony Room").venueStatus).toBe("closed");
    expect(byName(records, "The Black Cap").venueStatus).toBeUndefined();
    expect(byName(records, "The Sir George Robey").venueStatus).toBe("demolished");
    expect(byName(records, "The Old Bell").venueStatus).toBeUndefined();
  });
});

describe("slug — deterministic + unique with -2 collision suffix", () => {
  const records: HistoricPub[] = buildHistoricIndex({
    heritageCache: {
      ...FIXTURE_CACHE,
      "the bell": [{ source: "seed", fact: "Established 1720.", address: "2 Bell Lane" }],
      "the bell!": [{ source: "seed", fact: "A public house.", address: "3 Bell Lane" }],
    },
    dataset: [
      ...FIXTURE_DATASET,
      { ...FIXTURE_DATASET[0], pub_name: "The Bell", address: "2 Bell Lane" },
      { ...FIXTURE_DATASET[0], pub_name: "The Bell!", address: "3 Bell Lane" },
    ],
  });

  it("suffixes colliding slugs with -2 (and all slugs are unique)", () => {
    // "The Bell" and "The Bell!" both slugify to "the-bell".
    const first = byName(records, "The Bell").slug;
    const second = byName(records, "The Bell!").slug;
    expect(new Set([first, second]).size).toBe(2);
    expect([first, second].sort()).toEqual(["the-bell", "the-bell-2"]);
    const allSlugs = records.map((r) => r.slug);
    expect(new Set(allSlugs).size).toBe(allSlugs.length);
  });
});

describe("venue joins survive a renamed or merged dataset row", () => {
  // The dataset spells this pub differently from the heritage key, and its
  // earlier identity was merged into the row below, so neither the name index
  // nor the raw id reaches it. Both hops have to be followed.
  const RENAMED_DATASET = [
    {
      pub_name: "George (Southwark)",
      address: "75-77 Borough High Street",
      latitude: 51.5042,
      longitude: -0.089992,
      primary_borough: "Southwark",
    },
  ];
  const canonicalId: string = defined([
    ...(buildVenueIdIndex(RENAMED_DATASET) as Map<string, { venueId: string }>).keys(),
  ][0]);
  const MERGED_ID = "venue-gone";
  const CACHE = {
    "the george inn": [
      { source: "wikipedia", address: "75-77 Borough High Street", fact: "A galleried coaching inn rebuilt in 1677." },
    ],
  };

  it("joins through the alias map and keeps the heritage name", () => {
    const records: HistoricPub[] = buildHistoricIndex({
      heritageCache: CACHE,
      dataset: RENAMED_DATASET,
      venueAliases: { [MERGED_ID]: canonicalId },
      venueIdsByCacheKey: { "the george inn": MERGED_ID },
    });

    const george = byName(records, "The George Inn");
    expect(george.venueId).toBe(canonicalId);
    expect(george.borough).toBe("Southwark");
    expect(george.lat).toBe(51.5042);
    expect(george.lng).toBe(-0.089992);
    // The dataset spelling is what drifted, so adopting it would rename the
    // pub and move its page.
    expect(george.slug).toBe("the-george-inn");
  });
});

describe("the shipped historic index (generated artifact)", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "historic-shipped-"));
  const outPath = path.join(dir, "historic_pubs.json");
  const registryPath = path.join(dir, "freshness_registry.json");
  writeFileSync(registryPath, JSON.stringify(FIXTURE_REGISTRY));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  // public/data/historic_pubs.json is generated output, so the file that ships
  // must be exactly what the generator produces from today's inputs. A stale
  // artifact is what carried three venue links to pubs the dataset had already
  // renamed or dropped.
  it("is exactly what the generator writes from the current sources", async () => {
    await generate({ outPath, registryPath });
    expect(readFileSync(outPath, "utf8")).toBe(
      readFileSync("public/data/historic_pubs.json", "utf8"),
    );
  });

  it("names no venue the map cannot open", () => {
    const historic = JSON.parse(
      readFileSync("public/data/historic_pubs.json", "utf8"),
    ) as HistoricPub[];
    const listed = new Set(
      (
        (
          JSON.parse(readFileSync("public/data/venues_slim.json", "utf8")) as {
            rows?: { id: string }[];
          }
        ).rows ?? []
      ).map((row) => row.id),
    );
    const dangling = historic
      .filter((rec) => rec.venueId != null && !listed.has(rec.venueId))
      .map((rec) => `${rec.slug}:${rec.venueId}`);
    expect(dangling).toEqual([]);
  });

  it("keeps every curated venue link joined to a live venue", () => {
    const historic = JSON.parse(
      readFileSync("public/data/historic_pubs.json", "utf8"),
    ) as HistoricPub[];
    const listed = new Set(
      (
        (
          JSON.parse(readFileSync("public/data/venues_slim.json", "utf8")) as {
            rows?: { id: string }[];
          }
        ).rows ?? []
      ).map((row) => row.id),
    );
    const curatedKeys = Object.keys(
      VENUE_ID_BY_CACHE_KEY as Record<string, string>,
    );
    expect(curatedKeys.length).toBeGreaterThan(0);
    for (const cacheKey of curatedKeys) {
      const rec = historic.find((r) => r.slug === slugify(titleCase(cacheKey)));
      if (!rec) continue;
      expect(rec?.venueId, `${cacheKey} joins a venue`).toBeTruthy();
      expect(listed.has(rec?.venueId as string)).toBe(true);
      expect(rec?.borough).toBeTruthy();
      expect(typeof rec?.lat).toBe("number");
    }
  });
});

// F05: the publication gate. A fact written for us rather than for a reader is
// withheld and NAMED, never rewritten, so the cache entry behind it is what
// gets fixed. A record with nothing left to say is withheld whole rather than
// published with an empty description.
describe("buildHistoricPublication — internal language is quarantined", () => {
  const CACHE = {
    // One publishable fact and one internal note: the pub still publishes, on
    // the fact that was written for a reader.
    "the old bell": [
      { source: "wikipedia", address: "1 High Street", fact: "The Old Bell is a Grade II* listed pub rebuilt in 1670." },
      { source: "seed", address: "1 High Street", fact: "A useful reference stop for the seeded heritage route." },
    ],
    // Nothing but an internal note: the record is withheld whole.
    "the new inn": [
      { source: "seed", address: "9 Green Lane", fact: "Kept as a soft match until the exact pub is verified." },
    ],
  };

  const { records } = buildHistoricPublication({
    heritageCache: CACHE,
    dataset: FIXTURE_DATASET,
  });

  it("publishes the pub, without the sentence written for us", () => {
    const bell = byName(records, "The Old Bell");
    expect(bell.facts).toHaveLength(1);
    expect(bell.hook).toBe("The Old Bell is a Grade II* listed pub rebuilt in 1670.");
    expect(JSON.stringify(bell)).not.toContain("reference stop");
    // The register gives a grade. A sentence that claims one does not.
    expect(bell.listed).toBeNull();
  });
});

// F06: two pubs with one name are two pubs. The heritage cache is keyed by pub
// NAME, so one key collects facts about several, and the join then hangs them
// all on whichever venue came first. A fact naming a borough other than the
// joined venue's is quarantined, never merged into the card.
describe("buildHistoricPublication — a fact about another borough is quarantined", () => {
  const CACHE = {
    // Joined to the Camden row. One fact agrees by silence, one names Hackney.
    "the old bell": [
      { source: "wikipedia", address: "1 High Street", fact: "The Old Bell is a Grade II* listed pub rebuilt in 1670." },
      {
        source: "wikidata",
        address: "1 High Street",
        fact: "pub in Hackney, London",
        sourceRef: "https://en.wikipedia.org/wiki/The_Old_Bell,_Hackney",
      },
    ],
    // Joined to the Hackney row, and its only fact is about a Camden pub.
    "the new inn": [{ source: "wikidata", address: "9 Green Lane", fact: "pub in Camden, London" }],
  };

  const { records } = buildHistoricPublication({
    heritageCache: CACHE,
    dataset: FIXTURE_DATASET,
  });

  it("keeps the pub, on the fact that does not contradict its borough", () => {
    const bell = byName(records, "The Old Bell");
    expect(bell.borough).toBe("Camden");
    expect(bell.facts).toHaveLength(1);
    expect(JSON.stringify(bell)).not.toContain("Hackney");
  });
});

// F07: a year in a cited sentence is not automatically the pub's own date. The
// index publishes the value, its precision, the TYPE of event it dates and a
// label naming that type; `era`, the field every "oldest first" ordering reads,
// carries the value only where the type is evidence of age.
describe("buildHistoricPublication — a date says what it is a date of", () => {
  const CACHE = {
    "the old bell": [
      {
        source: "wikipedia",
        address: "1 High Street",
        fact: "The Old Bell is a Grade II* listed pub named after the highwayman John Bell, who was hanged nearby in 1701.",
      },
    ],
    "the new inn": [
      { source: "wikipedia", address: "9 Green Lane", fact: "The New Inn is a coaching inn built in 1670." },
    ],
  };

  const records: HistoricPub[] = buildHistoricIndex({
    heritageCache: CACHE,
    dataset: FIXTURE_DATASET,
  });

  it("publishes the event year, labelled, and orders nothing by it", () => {
    const bell = byName(records, "The Old Bell");
    expect(bell.dateValue).toBe("1701");
    expect(bell.datePrecision).toBe("year");
    expect(bell.dateType).toBe("associated_event");
    expect(bell.dateLabel).toBe("Linked to 1701");
    expect(bell.era).toBeNull();
  });
});

describe("shared heritage names require one address, postcode or coordinate match", () => {
  const hammersmith = {
    pub_name: "Black Lion", address: "2 S Black Lion Ln, London W6 9TJ",
    latitude: 51.4905, longitude: -0.24209, primary_borough: "Hammersmith and Fulham",
  };
  const kilburn = {
    pub_name: "Black Lion", address: "274 Kilburn High Road, London NW6 2BY",
    latitude: 51.5438, longitude: -0.199868, primary_borough: "Brent",
  };
  const hammerFact = {
    source: "wikidata", fact: "pub in Hammersmith, London", address: "W6 9TJ",
    sourceRef: "https://en.wikipedia.org/wiki/Black_Lion,_Hammersmith",
  };
  const kilburnFact = {
    source: "wikidata", fact: "pub in Kilburn, London", address: "274 Kilburn High Road",
    sourceRef: "https://en.wikipedia.org/wiki/Black_Lion,_Kilburn",
  };

  it.each([[hammersmith, kilburn], [kilburn, hammersmith]])("separates Black Lion facts and sources in either dataset order", (...dataset) => {
    const records: HistoricPub[] = buildHistoricIndex({
      heritageCache: { "black lion": [kilburnFact, hammerFact] }, dataset,
    });
    expect(records).toHaveLength(2);
    expect(records.find((record) => record.borough === "Hammersmith and Fulham")?.facts).toEqual([
      { source: hammerFact.source, fact: hammerFact.fact, sourceRef: hammerFact.sourceRef },
    ]);
    expect(records.find((record) => record.borough === "Brent")?.facts).toEqual([
      { source: kilburnFact.source, fact: kilburnFact.fact, sourceRef: kilburnFact.sourceRef },
    ]);
  });

  it("keeps an article the Wikipedia list added as another venue off a unique name", () => {
    const putneyArticle = "https://en.wikipedia.org/wiki/The_White_Lion,_Putney";
    const coventGardenArticle = "https://en.wikipedia.org/wiki/White_Lion,_Covent_Garden";
    const { records, quarantined } = buildHistoricPublication({
      heritageCache: { "white lion": [
        { source: "wikidata", fact: "pub in Putney, London", sourceRef: putneyArticle },
        { source: "wikidata", fact: "pub in Covent Garden, London", sourceRef: coventGardenArticle },
      ] },
      dataset: [
        { pub_name: "White Lion", address: "Wandsworth, Greater London", latitude: 51.465737, longitude: -0.21466,
          primary_borough: "Wandsworth", source_datasets: "wikipedia_london_list", comment: `Wikipedia: ${putneyArticle}` },
        { pub_name: "The White Lion", address: "24 James Street, Covent Garden, WC2E 8NS", latitude: 51.5128,
          longitude: -0.12389, primary_borough: "Westminster", source_datasets: "wikipedia_london_list",
          comment: `Wikipedia: ${coventGardenArticle}` },
      ],
    });
    expect(records.map((record: HistoricPub) => [record.borough, record.facts])).toEqual([
      ["Wandsworth", [{ source: "wikidata", fact: "pub in Putney, London", sourceRef: putneyArticle }]],
    ]);
    expect(quarantined).toEqual([expect.objectContaining({ reason: "article-describes-another-venue" })]);
  });

  it("withholds demolished Blackheath history from Camden and an unverified Blackheath row", () => {
    const cache = { "green man": [{ source: "wikidata",
      fact: "demolished pub in Blackheath, London, England",
      sourceRef: "https://en.wikipedia.org/wiki/Green_Man,_Blackheath",
    }] };
    expect(buildHistoricIndex({ heritageCache: cache, dataset: [
      { ...hammersmith, pub_name: "Green Man", address: "383 Euston Road, NW1 3AU", primary_borough: "Camden" },
      { ...kilburn, pub_name: "Green Man", address: "Greenwich, Greater London", primary_borough: "Greenwich" },
    ] })).toEqual([]);
  });
});
