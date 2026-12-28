// Runs the history properties against a pre-fix copy of lib/ and components/.
//
// HISTORY_PREFIX_ROOT names a folder that holds both as they were at the parent
// of a fix commit (tools/prefix.mjs writes it). "@/lib/..." and
// "@/components/..." resolve there, and every other "@/..." path resolves to
// this checkout. With the variable unset, the properties run against this
// checkout, without the generated-data setup.
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const root = fileURLToPath(new URL("../../../../", import.meta.url)).replace(/\/$/, "");
const prefix = process.env.HISTORY_PREFIX_ROOT;

export default defineConfig({
  root,
  resolve: {
    alias: [
      // The marker package throws outside a server build. Its own stub does not.
      { find: /^server-only$/, replacement: `${root}/node_modules/server-only/empty.js` },
      ...(prefix ? [{ find: /^@\/(lib|components)\/(.*)$/, replacement: `${prefix}/$1/$2` }] : []),
      { find: /^@\/(.*)$/, replacement: `${root}/$1` },
    ],
  },
  test: {
    environment: "node",
    include: ["__tests__/invariants/history/*.property.test.ts"],
    testTimeout: 120_000,
  },
});
