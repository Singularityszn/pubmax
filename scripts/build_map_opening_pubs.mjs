import { readFileSync } from "node:fs";
import { rolldown } from "rolldown";
import { readWorkingTreeCommitSha, requireDataRevision } from "../lib/dataRevision.mjs";
import { MAPLIBRE_VERSION } from "../lib/maplibreVendor.mjs";
import { rowsFromSlimPayload } from "../lib/slimPayload";
import { slimVenuesToPins } from "../lib/slimPins";
import { defaultVenueKindVisibility, filterVenuesByKind } from "../lib/venueKindFilters";
import { pubsToGeoJSON } from "../lib/mapGeoJson";
import { buildMapLibreBrowser } from "./lib/buildMapLibreBrowser.mjs";

const target = `public/vendor/maplibre/${MAPLIBRE_VERSION}`;
await buildMapLibreBrowser(target);

// Precompute the exact opening GeoJSON from the shipped core pack using the
// app's own filter and price functions so the cold phone boot bundle ships no
// closure tables, price-lane resolvers or venue index parsers.
const corePayload = JSON.parse(readFileSync("public/data/venues_slim.core.json", "utf8"));
const coreRows = rowsFromSlimPayload(corePayload);
if (!coreRows?.length) {
  throw new Error("public/data/venues_slim.core.json yielded no opening venue rows");
}
const openingVenues = filterVenuesByKind(slimVenuesToPins(coreRows), defaultVenueKindVisibility());
const openingGeoJson = pubsToGeoJSON(openingVenues, new Map(), null);

const icons = [];
const iconIndex = new Map();
const kinds = [];
const kindIndex = new Map();
const drinkKinds = [];
const drinkKindIndex = new Map();
const intern = (list, map, value) => {
  const existing = map.get(value);
  if (existing !== undefined) return existing;
  const idx = list.length;
  list.push(value);
  map.set(value, idx);
  return idx;
};

const packedFeatures = openingGeoJson.features.map((feature) => {
  const p = feature.properties ?? {};
  const [lng, lat] = feature.geometry.coordinates;
  const flags =
    (p.story ? 1 : 0) |
    (p.drops ? 2 : 0) |
    (p.provisional ? 4 : 0) |
    (p.serves ? 8 : 0) |
    (p.scraped ? 16 : 0) |
    (p.legacyOsmBar ? 32 : 0);
  return [
    p.id,
    p.name,
    lng,
    lat,
    p.bucket,
    intern(icons, iconIndex, p.icon),
    intern(kinds, kindIndex, p.kind),
    intern(drinkKinds, drinkKindIndex, p.drinkKind),
    p.entranceSeed,
    p.fairPence ?? null,
    p.priceLabel ?? null,
    p.clusterPrice ?? null,
    p.figureGbp ?? null,
    flags,
  ];
});

const packedOpeningData = {
  icons,
  kinds,
  drinkKinds,
  features: packedFeatures,
};

const VIRTUAL_OPENING_DATA = "\0virtual:opening-pubs-data";
const precomputedOpeningPlugin = {
  name: "precomputed-opening-pubs-data",
  resolveId(id) {
    if (id === "virtual:opening-pubs-data") return VIRTUAL_OPENING_DATA;
    return null;
  },
  load(id) {
    if (id !== VIRTUAL_OPENING_DATA) return null;
    return {
      code: `export default ${JSON.stringify(packedOpeningData)};`,
      moduleType: "js",
    };
  },
};

// A standalone module for the prerendered phone map, with no React runtime.
const revision = requireDataRevision(process.env, { workingTreeSha: readWorkingTreeCommitSha() });
const bundle = await rolldown({
  input: "components/map/canvas/openingPubs.ts",
  tsconfig: "./tsconfig.json",
  platform: "browser",
  plugins: [precomputedOpeningPlugin],
  transform: {
    define: {
      "process.env.NODE_ENV": '"production"',
      "process.env.NEXT_PUBLIC_SW_VERSION": JSON.stringify(revision),
    },
  },
});
await bundle.write({
  file: `${target}/opening-pubs.mjs`,
  format: "esm",
  minify: true,
});
await bundle.close();
