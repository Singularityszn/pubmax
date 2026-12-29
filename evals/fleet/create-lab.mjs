import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildIndex } from "./resources.mjs";

const [destination, revision, ...extra] = process.argv.slice(2);
if (!destination || extra.length || (revision && !/^[0-9a-f]{7,40}$/.test(revision))) {
  throw new Error("Usage: npm run eval:fleet:create -- NEW_DIRECTORY [BASE_SHA]");
}
const root = fileURLToPath(new URL("../../", import.meta.url));
const target = resolve(destination);
const instructions = ["AGENTS.md", "CLAUDE.md", ".agents/skills/verify-pubmax/SKILL.md"];
const guides = ["manual.md", "features/README.md", "features/home-pour.md", "features/map.md", "features/venue-page.md"]
  .map(name => ".agents/skills/verify-pubmax/" + name);
const tools = [
  "package.json", "lib/dataRevision.mjs", "scripts/design-proof.mjs", "scripts/read-skill.mjs",
  "scripts/run-with-restored-next-env.mjs", "scripts/lib/committedBundledDataPaths.mjs",
  "scripts/e2e/reserve-ports.mjs", "scripts/lib/designProof.mjs", "scripts/lib/uiUxBattleTestBrowser.mjs",
];
const profile = ["system.md", "tools.json", "actions.json"];
const files = [
  "package-lock.json", "scripts/check_node_modules_fresh.mjs", "scripts/check_review_scope.mjs",
  ...["README.md", "create-lab.mjs", "astra.mjs", "run.mjs", "report.mjs", "replay.mjs", "checkout.mjs", "resources.mjs", "workflows.mjs",
    "arguments.json", "cases.json", "holdout.json", "host.json", "incidents.json", "limits.json",
    "open.json", "pipeline.json", "recent.json", "recovery.json", "transfer.json", "workflows.json",
    "diagnostics.json", "field.json", "fresh.json", "short.json",
    ...["browser", "shell"].flatMap(name => [".json", ".mjs", "-tools.json"].map(ext => "experiments/" + name + ext)),
    ...profile.map(f => "reference/" + f)].map(f => "evals/fleet/" + f),
];
function write(name, bytes) {
  const path = join(target, name);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, bytes, { flag: "wx", mode: 0o600 });
}
const git = (...args) => execFileSync("git", args, { cwd: root });
const shared = [...instructions, ...guides.filter(name => existsSync(join(root, name))), ...tools,
  ...profile.map(name => "evals/fleet/" + name)];
const present = revision ? git("ls-tree", "-r", "--name-only", revision, "--", ...shared).toString().split("\n") : shared;
if (!instructions.every(file => present.includes(file))) throw new Error("Baseline is missing the project instructions or skill");
const entries = new Map([...files, ...shared].map(name => [name, readFileSync(join(root, name))]));
const config = "evals/fleet/config-index.json";
entries.set(config, existsSync(join(root, config)) ? readFileSync(join(root, config)) :
  buildIndex(file => readFileSync(join(root, file))));
entries.set("original/" + config, revision ? buildIndex(file => git("show", revision + ":" + file)) : entries.get(config));
for (const name of shared) {
  if (present.includes(name)) entries.set("original/" + name, revision ? git("show", revision + ":" + name) : entries.get(name));
}
for (const name of profile) {
  const path = "evals/fleet/" + name;
  if (!present.includes(path)) entries.set("original/" + path, entries.get("evals/fleet/reference/" + name));
}
mkdirSync(dirname(target), { recursive: true });
mkdirSync(target, { mode: 0o700 });
for (const [name, bytes] of entries) write(name, bytes);
write(".npmrc", "ignore-scripts=true\n");
write(".gitignore", "node_modules/\nartifacts/\n*.jsonl\n");
console.log("Created", target);
console.log("Run npm ci in the new directory. Then run npm run eval:fleet -- --case route.");
