import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const SIZE_BANDS = [
  { name: "size:XS", min: 0, max: 9, color: "3CBF00" },
  { name: "size:S", min: 10, max: 29, color: "5D9801" },
  { name: "size:M", min: 30, max: 99, color: "7F7203" },
  { name: "size:L", min: 100, max: 499, color: "A14C05" },
  { name: "size:XL", min: 500, max: 999, color: "C32607" },
  { name: "size:XXL", min: 1000, max: Infinity, color: "E50009" },
];

const GENERATED_DATA = [/^public\/data\//, /^data\/uk_prices\//, /^data\/cities\//, /^data\/generated\//];
const MIGRATION = /^supabase\/migrations\//;

export const LABELS = [
  ...SIZE_BANDS.map(({ name, min, max, color }) => ({
    name,
    color,
    description: max === Infinity ? `${min}+ changed lines` : `${min}-${max} changed lines`,
  })),
  { name: "data", color: "0E8A16", description: "Changes generated data: public/data, data/uk_prices, data/cities or data/generated" },
  { name: "migration", color: "B60205", description: "Adds or changes a Supabase migration" },
  { name: "needs-deploy-step", color: "D93F0B", description: "A migration must be applied at deploy" },
  { name: "pr:in-progress", color: "FBCA04", description: "An agent is working on this PR" },
  { name: "pr:ready", color: "0E8A16", description: "Every gate passed. Waits for the captain to merge" },
  { name: "pr:needs-captain", color: "D93F0B", description: "Needs the captain's decision, or is blocked" },
  { name: "pr:needs-julius", color: "D93F0B", description: "Needs the owner, or is blocked" },
  { name: "pr:in-merge-queue", color: "1D76DB", description: "In the merge queue" },
  { name: "vouch:trusted", color: "0E8A16", description: "Trusted author" },
  { name: "takeover:blocked", color: "B60205", description: "Takeover blocked; reason in the PR body" },
  { name: "takeover:in-progress", color: "FBCA04", description: "A takeover lead is working on this PR" },
  { name: "takeover:needs-julius", color: "D93F0B", description: "Takeover complete; the owner decides" },
  { name: "takeover:ready", color: "0E8A16", description: "Takeover complete; ready when gates pass" },
  { name: "via-triage:would-merge", color: "0E8A16", description: "Triage recommends this PR for merge" },
  { name: "preview:web", color: "1D76DB", description: "Web preview available" },
  { name: "📱 Native Change", color: "1D76DB", description: "Changes native app behaviour" },
  { name: "security", color: "B60205", description: "Security-related change" },
  { name: "performance", color: "D4C5F9", description: "Performance-related change" },
  { name: "dependencies", color: "0366D6", description: "Dependency-related change" },
  { name: "needs-tests", color: "FBCA04", description: "Needs additional tests" },
  { name: "social", color: "C5DEF5", description: "Area: friends, crews and sharing" },
  { name: "plans", color: "C5DEF5", description: "Area: Plan and nights out" },
  { name: "prices", color: "C5DEF5", description: "Area: prices, Pint Drops and price data" },
  { name: "map", color: "C5DEF5", description: "Area: the map, pins and the venue sheet" },
  { name: "auth", color: "C5DEF5", description: "Area: sign-in, accounts and RLS" },
  { name: "push", color: "C5DEF5", description: "Area: push notifications" },
  { name: "ci", color: "C5DEF5", description: "Area: workflows, gates and tooling" },
];

const AUTO_LABELS = new Set([...SIZE_BANDS.map(({ name }) => name), "data", "migration"]);

export const isGeneratedData = (path) => GENERATED_DATA.some((pattern) => pattern.test(path));

export function sizeLabel(lines) {
  return SIZE_BANDS.find(({ min, max }) => lines >= min && lines <= max).name;
}

export function autoLabels(files) {
  let lines = 0;
  let data = false;
  let migration = false;
  for (const { filename, additions = 0, deletions = 0 } of files) {
    if (isGeneratedData(filename)) data = true;
    lines += additions + deletions;
    if (MIGRATION.test(filename)) migration = true;
  }
  return [sizeLabel(lines), ...(data ? ["data"] : []), ...(migration ? ["migration"] : [])];
}

export function labelChanges(current, wanted) {
  return {
    add: wanted.filter((name) => !current.includes(name)),
    remove: current.filter((name) => AUTO_LABELS.has(name) && !wanted.includes(name)),
  };
}

export const revisionChanged = (before, after) => before.head !== after.head || before.base !== after.base;

const gh = (args, input) => execFileSync("gh", args, { encoding: "utf8", input, stdio: ["pipe", "pipe", "inherit"] });

function apply(repo, number, checkHead = false) {
  const pr = JSON.parse(gh(["api", `repos/${repo}/pulls/${number}`, "--jq", "{head: .head.sha, base: .base.ref, changed_files}"]));
  const files = gh(["api", "--paginate", `repos/${repo}/pulls/${number}/files?per_page=100`, "--jq", ".[] | {filename, additions, deletions}"])
    .split("\n").filter(Boolean).map((line) => JSON.parse(line));
  if (files.length < pr.changed_files) console.warn(`::warning::PR #${number}: size is computed from an incomplete file list (${files.length} of ${pr.changed_files} files).`);
  const current = gh(["api", `repos/${repo}/issues/${number}/labels?per_page=100`, "--jq", ".[].name"]).split("\n").filter(Boolean);
  const { add, remove } = labelChanges(current, autoLabels(files));
  if (checkHead && revisionChanged(pr, JSON.parse(gh(["api", `repos/${repo}/pulls/${number}`, "--jq", "{head: .head.sha, base: .base.ref}"])))) {
    console.log(`PR #${number}: skipped because the head or base changed.`);
    return;
  }
  for (const name of remove) {
    try {
      execFileSync("gh", ["api", "--method", "DELETE", `repos/${repo}/issues/${number}/labels/${encodeURIComponent(name)}`, "--silent"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    } catch (error) {
      if (!/\(HTTP 404\)/.test(error.stderr ?? "")) throw error;
    }
  }
  if (add.length > 0) gh(["api", "--method", "POST", `repos/${repo}/issues/${number}/labels`, "--input", "-", "--silent"], JSON.stringify({ labels: add }));
  console.log(`PR #${number}: ${files.length} files. Added [${add.join(", ")}]. Removed [${remove.join(", ")}].`);
}

function sync(repo) {
  for (const { name, color, description } of LABELS) {
    gh(["label", "create", name, "--repo", repo, "--color", color, "--description", description, "--force"]);
    console.log(`${name}: ${description}`);
  }
}

function backfill(repo) {
  const numbers = gh(["api", "--paginate", `repos/${repo}/pulls?state=open&per_page=100`, "--jq", ".[].number"])
    .split("\n").filter(Boolean);
  for (const number of numbers) apply(repo, number, true);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, repo, number] = process.argv.slice(2);
  if (command === "apply" && repo && /^\d+$/.test(number ?? "")) apply(repo, number);
  else if (command === "sync" && repo) sync(repo);
  else if (command === "backfill" && repo) backfill(repo);
  else {
    console.error("Usage: node scripts/ci/pr-labels.mjs sync <owner/repo>\n       node scripts/ci/pr-labels.mjs apply <owner/repo> <pr-number>\n       node scripts/ci/pr-labels.mjs backfill <owner/repo>");
    process.exitCode = 2;
  }
}
