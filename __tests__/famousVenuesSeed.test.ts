import { readFileSync } from "node:fs";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { isFoodCategory } from "@/lib/food";
import { nightOutPlaceRowValidationErrors } from "@/lib/nightOutPlaceContract.mjs";
import { famousRowsForRebuild } from "@/scripts/build_slim_index.mjs";
import { isCurrentFamousVenue } from "@/scripts/lib/currentFamousVenue.mjs";
import { famousSeedLapsedAt } from "./helpers/currentFamousVenues";

const ROOT = path.resolve(__dirname, "..");
const FAME_GATES = new Set([
  "recognition",
  "longevity",
  "cultural_weight",
  "distinct_experience",
]);

type FamousVenueRow = {
  id: string;
  name: string;
  address: string;
  borough: string;
  lat: number;
  lng: number;
  kind: "bar" | "food" | "restaurant";
  hasStory: true;
  fameGates: Array<{ kind: string; sourceUrl: string }>;
  category: "bar" | "late_food" | "restaurant";
  job: "late_night_bar" | "crawl_ending_food" | "near_pub_food";
  description: string;
  area: string;
  location: { lat: number; lng: number };
  sourceUrl: string;
  sourceName: string;
  observedAt: string;
  expiresAt: string;
  discoveredVia: "manual";
  extractedVia: "manual";
  anchor?: {
    kind:
      | "house_cocktail"
      | "pint"
      | "wine"
      | "large_doner"
      | "signature_item"
      | "signature_dish";
    label: string;
    course?: string;
    price: number;
    observedAt: string;
    sourceUrl: string;
  };
  story: { text: string; sourceUrl: string };
  placesNameAliases?: string[];
};

function loadSeed(file: string): FamousVenueRow[] {
  return JSON.parse(
    readFileSync(path.join(ROOT, "data", "famous_venues", file), "utf8"),
  ) as FamousVenueRow[];
}

const PACKS = [
  ["bars.json", 24, "bar"],
  ["late_food.json", 17, "food"],
  ["restaurants.json", 21, "restaurant"],
] as const;

describe("famous venue seeds", () => {
  it("retains the full history of withheld venues without recommending or declaring them closed", () => {
    type Audit = { rows: Array<{
      status: string;
      reason: string;
      restorationRequirements: string[];
      originalSeedRow: FamousVenueRow;
    }> };
    const loadAudit = (file: string) => JSON.parse(readFileSync(
      path.join(ROOT, "data/famous_venues", file), "utf8",
    )) as Audit;
    const october = loadAudit("withheld_2026-10-21.json");
    const november = loadAudit("withheld_2026-11-06.json");
    const lateNovember = loadAudit("withheld_2026-11-22.json");
    expect(october.rows).toHaveLength(18);
    expect(november.rows.map((row) => row.originalSeedRow.id)).toEqual([
      "bar-oriole", "food-antepliler", "restaurant-st-john-smithfield", "restaurant-veeraswamy",
    ]);
    expect(lateNovember.rows.map((row) => row.originalSeedRow.id)).toEqual(["bar-punch-room"]);
    const december = loadAudit("withheld_2026-12-09.json");
    expect(december.rows.map((row) => row.originalSeedRow.id)).toEqual([
      "bar-viajante87", "food-kebab-kid-fulham", "restaurant-hoppers-soho",
    ]);
    const audit = { rows: [...october.rows, ...november.rows, ...lateNovember.rows, ...december.rows] };
    const active = PACKS.flatMap(([file]) => loadSeed(file));
    expect(active).toHaveLength(62);
    const activeIds = new Set(active.map((row) => row.id));
    expect(activeIds.has("food-lahore-kebab-house")).toBe(true);
    for (const row of audit.rows) {
      expect(row.status).toBe("withheld_unverified");
      expect(row.reason.length).toBeGreaterThan(0);
      expect(row.restorationRequirements.length).toBeGreaterThan(0);
      expect(activeIds.has(row.originalSeedRow.id)).toBe(false);
      expect(nightOutPlaceRowValidationErrors(row.originalSeedRow)).toEqual([]);
    }
    expect(new Set([...activeIds, ...audit.rows.map((row) => row.originalSeedRow.id)]).size).toBe(88);
    const swift = audit.rows.find((row) => row.originalSeedRow.id === "bar-swift-soho");
    expect(swift?.originalSeedRow.anchor).toMatchObject({ price: 14, observedAt: "2026-07-26" });
    const shipped = new Set(JSON.parse(readFileSync(
      path.join(ROOT, "public/data/venues_slim.json"), "utf8",
    )).rows.map((row: { id: string }) => row.id));
    for (const row of audit.rows) expect(shipped.has(row.originalSeedRow.id)).toBe(false);
  });

  it.each([...PACKS])(
    "%s contains exactly %i contract-valid venues",
    (file, count, kind) => {
      const rows = loadSeed(file);
      expect(rows).toHaveLength(count);
      expect(new Set(rows.map((row) => row.id)).size).toBe(count);

      for (const row of rows) {
        expect(row.id).toMatch(
          /^(?:(?:bar|food|restaurant)-[a-z0-9-]+|venue-[a-z0-9]+)$/,
        );
        expect(row.name.trim().length).toBeGreaterThan(1);
        expect(row.address.trim().length).toBeGreaterThan(5);
        expect(row.borough.trim().length).toBeGreaterThan(1);
        expect(row.kind).toBe(kind);
        expect(row.category).toBe(
          kind === "bar" ? "bar" : kind === "food" ? "late_food" : "restaurant",
        );
        expect(row.job).toBe(
          kind === "bar"
            ? "late_night_bar"
            : kind === "food"
              ? "crawl_ending_food"
              : "near_pub_food",
        );
        expect(row.hasStory).toBe(true);
        expect(row.lat).toBeGreaterThanOrEqual(51.26);
        expect(row.lat).toBeLessThanOrEqual(51.72);
        expect(row.lng).toBeGreaterThanOrEqual(-0.55);
        expect(row.lng).toBeLessThanOrEqual(0.3);
        expect(
          new Set(row.fameGates.map((gate) => gate.kind)).size,
        ).toBeGreaterThanOrEqual(2);
        expect(
          row.fameGates.every(
            (gate) =>
              FAME_GATES.has(gate.kind) && /^https:\/\//.test(gate.sourceUrl),
          ),
        ).toBe(true);
        // Fame must not be self-attested: at least one gate has to cite a host
        // other than the venue's own site.
        expect(
          row.fameGates.some(
            (gate) =>
              new URL(gate.sourceUrl).hostname !==
              new URL(row.sourceUrl).hostname,
          ),
          `${row.id} has no independent fame-gate source`,
        ).toBe(true);
        expect(row.sourceUrl).toMatch(/^https:\/\//);
        expect(Number.isNaN(Date.parse(row.observedAt))).toBe(false);
        if (kind === "restaurant") {
          expect(row.id).toMatch(/^restaurant-[a-z0-9-]+$/);
        }
        const { anchor } = row;
        if (anchor) {
          expect(anchor.price).toBeGreaterThan(0);
          if (kind === "restaurant") {
            expect(anchor.kind).toBe("signature_dish");
            expect(
              isFoodCategory(anchor.course),
              `${row.id} anchor course "${anchor.course}"`,
            ).toBe(true);
          } else {
            expect(anchor.course, `${row.id} is not a dish`).toBeUndefined();
          }
          expect(anchor.label.trim().length).toBeGreaterThan(2);
          expect(anchor.sourceUrl).toMatch(/^https:\/\//);
          expect(Number.isNaN(Date.parse(anchor.observedAt))).toBe(false);
        } else {
          expect(
            isCurrentFamousVenue(row, Date.parse(`${row.observedAt}T12:00:00.000Z`)),
            `${row.id} has no anchor, so it is withheld`,
          ).toBe(false);
        }
        expect(row.story.text.trim().length).toBeGreaterThan(20);
        expect(row.story.sourceUrl).toMatch(/^https:\/\//);
        expect(nightOutPlaceRowValidationErrors(row)).toEqual([]);
      }
    },
  );

  describe("slim rebuild", () => {
    type SlimPayload = { generatedAt: string; rows: { id: string; kind: string; anchorLabel?: string }[] };
    const committedSlim = (): SlimPayload =>
      JSON.parse(
        readFileSync(path.join(ROOT, "public", "data", "venues_slim.json"), "utf8"),
      ) as SlimPayload;
    const seedRows = () => PACKS.flatMap(([file]) => loadSeed(file));

    afterEach(() => {
      vi.useRealTimers();
      vi.restoreAllMocks();
    });

    it("refuses a refresh that drops famous venues the last index shipped", () => {
      vi.spyOn(console, "log").mockImplementation(() => {});
      const lapsedAt = famousSeedLapsedAt();
      expect(() =>
        famousRowsForRebuild(seedRows(), {
          lastSlim: committedSlim(),
          removedIds: [],
          refreshAt: lapsedAt,
        }),
      ).toThrow(/slim rebuild would drop famous venue/);
      expect(() =>
        famousRowsForRebuild(seedRows(), {
          lastSlim: { generatedAt: committedSlim().generatedAt, rows: [] },
          removedIds: [],
          refreshAt: lapsedAt,
        }),
      ).toThrow(/slim rebuild would keep 0 famous venues/);
    });
  });
});
