import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const index = "evals/fleet/config-index.json";
const sources = [
  "e2e/helpers/authDoubles.ts", "lib/mapDataRevision.ts", "lib/dataRevision.mjs",
  "scripts/design-proof.mjs", "scripts/run-with-restored-next-env.mjs", "playwright.config.ts",
];

// Copy only static references. Never read the values from the process or from a .env file.
export function buildIndex(read) {
  const entries = sources.map(file => {
    const text = read(file).toString();
    const names = new Set([...text.matchAll(/\bprocess\.env\.([A-Z][A-Z0-9_]*)\b/g)].map(m => m[1]));
    return [file, [...names].sort()];
  });
  return JSON.stringify(Object.fromEntries(entries), null, 2) + "\n";
}

export function loadResources(dir, files, skillPath) {
  const file = join(dir, index);
  files[index] = existsSync(file) ? readFileSync(file, "utf8") : buildIndex(path => readFileSync(join(dir, path)));
  const catalog = JSON.parse(files[index]);
  const linked = [];
  if (files[skillPath]) {
    for (const guide of ["manual.md", "features/README.md"]) {
      if (!files[skillPath].includes("](" + guide)) continue;
      const name = skillPath.replace(/SKILL\.md$/, guide);
      files[name] = readFileSync(join(dir, name), "utf8");
      linked.push(name);
    }
  }
  return { catalog, index, linked };
}
