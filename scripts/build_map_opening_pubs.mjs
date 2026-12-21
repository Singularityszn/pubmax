import { rolldown } from "rolldown";
import { readWorkingTreeCommitSha, requireDataRevision } from "../lib/dataRevision.mjs";
import { MAPLIBRE_VERSION } from "../lib/maplibreVendor.mjs";
import { buildMapLibreBrowser } from "./lib/buildMapLibreBrowser.mjs";

const target = `public/vendor/maplibre/${MAPLIBRE_VERSION}`;
await buildMapLibreBrowser(target);

// A standalone module for the prerendered phone map, with no React runtime.
const revision = requireDataRevision(process.env, { workingTreeSha: readWorkingTreeCommitSha() });
const bundle = await rolldown({
  input: "components/map/canvas/openingPubs.ts",
  tsconfig: "./tsconfig.json",
  platform: "browser",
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
