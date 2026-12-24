import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { rolldown } from "rolldown";
import { readWorkingTreeCommitSha, requireDataRevision } from "../lib/dataRevision.mjs";
import { MAPLIBRE_VERSION } from "../lib/maplibreVendor.mjs";
import { buildMapLibreBrowser } from "./lib/buildMapLibreBrowser.mjs";

const target = `public/vendor/maplibre/${MAPLIBRE_VERSION}`;
await buildMapLibreBrowser(target);

// A standalone module for the prerendered phone map, with no React runtime.
const revision = requireDataRevision(process.env, { workingTreeSha: readWorkingTreeCommitSha() });
const closuresPath = resolve("data/confirmed_pub_closures.json");
const trimOpeningClosures = {
  name: "trim-opening-closures",
  load(id) {
    if (id !== closuresPath) return null;
    const rows = JSON.parse(readFileSync(id, "utf8")).map((row) => ({
      venueId: row.venueId,
      ...(row.osmRef ? { osmRef: row.osmRef } : {}),
      ...(row.observedAt ? { observedAt: row.observedAt } : {}),
      ...(row.reopensBy ? { reopensBy: row.reopensBy } : {}),
      ...(row.goneForGood ? { goneForGood: row.goneForGood } : {}),
    }));
    return { code: `export default ${JSON.stringify(rows)};`, moduleType: "js" };
  },
};
const bundle = await rolldown({
  input: "components/map/canvas/openingPubs.ts",
  tsconfig: "./tsconfig.json",
  platform: "browser",
  plugins: [trimOpeningClosures],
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
