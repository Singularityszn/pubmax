import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { canonicalizeDataset } from "@/scripts/lib/venueCanonicalization.mjs";

const root = path.resolve(__dirname, "..");
const read = (file: string) => JSON.parse(readFileSync(path.join(root, "public/data", file), "utf8"));

describe("merged venue pins", () => {
  it.each([
    ["venue-1qxsjqv", "venue-1tmmi9v"],
    ["venue-1i5w333", "venue-10paqy"],
    ["food-duck-waffle", "restaurant-duck-and-waffle"],
  ])("emits only the canonical pin for %s", (former, canonical) => {
    const aliases = read("venue_id_aliases.json").aliases;
    const rows = read("venues_slim.json").rows as { id: string }[];
    expect(aliases[former]).toBe(canonical);
    expect(rows.filter((row) => row.id === former || row.id === canonical).map((row) => row.id)).toEqual([canonical]);
  });

  it("clears the former Wetherspoon website on the OSM record", () => {
    const osm = {
      pub_name: "The Miller's Well", address: "419-423, Barking Road, London, E6 2JX",
      latitude: 51.5334728, longitude: 0.0563692, pub_key: "056d728c33c8",
      website: "https://www.jdwetherspoon.com/pubs/all-pubs/england/london/the-millers-well-east-ham",
    };
    expect(canonicalizeDataset([osm]).rows[0]?.website).toBe("");
  });

  it.each(["venues_slim.json", "venues_slim.cell.51.525_0.050.json"])("retains Miller's Well outdoor evidence in %s", (file) => {
    const venue = read(file).rows.find((row: { id: string }) => row.id === "venue-10paqy");
    expect(venue?.filterHints.outdoorSeating).toEqual([true, "OpenStreetMap", "2026-10-05"]);
  });
});
