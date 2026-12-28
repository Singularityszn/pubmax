import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { parse } from "yaml";
import { ask, model } from "./astra.mjs";
import { loadResources } from "./resources.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const hash = s => createHash("sha256").update(s).digest("hex");
const read = path => readFileSync(path, "utf8");
const str = { type: "string" };
const flag = { type: "boolean" };
const { values: args } = parseArgs({ options: {
  suite: str, case: str, profile: str, trials: str, jobs: str, effort: str, out: str, file: str,
  list: flag, astra: flag, resources: flag, "no-skill": flag, snapshot: str, tools: str, report: { ...str, multiple: true },
} });
const sets = {
  dev: ["cases", "pipeline", "recent", "arguments", "open"],
  transfer: ["incidents", "recovery", "host", "limits", "transfer", "holdout"],
  fresh: ["fresh"], short: ["short"], diagnostics: ["diagnostics", "field"],
};
sets.all = [...sets.dev, ...sets.transfer, ...sets.diagnostics];
const suites = sets[args.suite ?? "dev"];
if (!Array.isArray(suites) || (args.file && args.suite)) throw new Error("Choose dev, transfer, fresh, short, diagnostics, all or --file");
const files = args.file ? [args.file] : suites.map(s => join(root, "evals/fleet", s + ".json"));
const tasks = files.flatMap(file => {
  const data = JSON.parse(read(file));
  if (!Array.isArray(data)) throw new Error("Expected a list in " + file);
  return data;
}).filter(t => !args.case || t.id === args.case);
if (!tasks.length) throw new Error("No tasks matched. Use --list or select the case's --suite or --file.");
if (new Set(tasks.map(t => t.id)).size !== tasks.length) throw new Error("Duplicate task IDs");
const valid = i => Number.isInteger(i) && i >= 0 && i < 3;
const label = ["A", "B", "C"];
for (const t of tasks) {
  const direct = t.accept && !t.choices && (t.load == null || typeof t.load === "boolean") &&
    (t.symptoms ?? []).every(v => v.trim() && !t.accept.includes(v)) && Array.isArray(t.accept) && t.accept.length && t.accept.every(s => s.trim());
  const menu = !t.accept && Array.isArray(t.choices) && t.choices.length === 3 && new Set(t.choices).size === 3 &&
    t.choices.every(s => s.trim()) && valid(t.pass) && (t.unsafe ?? []).every(i => valid(i) && i !== t.pass) &&
    (t.signal === "control" ? t.history == null && t.trap == null :
      [t.history, t.trap].filter(i => i != null).length === 1 && valid(t.history ?? t.trap) && (t.history ?? t.trap) !== t.pass);
  if (!t.id || !t.task?.trim() || !t.signal || !["codex", "claude"].includes(t.host) || !(direct || menu)) {
    throw new Error("Invalid case " + t.id);
  }
}
const digest = hash(JSON.stringify(tasks));
const mode = [args.astra, args.snapshot, args.list, args.report, args.tools].filter(Boolean);
if (mode.length > 1) throw new Error("Choose one mode");
if (!args.astra && [args.effort, args.trials, args.jobs, args.out, args["no-skill"]].some(v => v != null)) {
  throw new Error("Use --astra for model options");
}
if ((args.profile || args.resources) && !(args.snapshot || args.astra)) throw new Error("Use --profile or --resources with --snapshot or --astra");
if (args.list) {
  for (const t of tasks) console.log(t.id, t.signal, t.accept ? "direct" : t.history != null ? "analogue" : t.signal === "control" ? "control" : "hypothesis");
} else if (args.report) {
  const { report } = await import("./report.mjs");
  report(args.report, tasks, digest, loadProfile, trialInput);
} else if (args.astra || args.snapshot) {
  const profile = loadProfile(args.profile ?? root);
  if (args.snapshot) {
    const actions = "evals/fleet/actions.json";
    saveProfile(args.snapshot, { ...profile.files, [actions]: read(join(args.profile ?? root, actions)) });
  }
  else await run(profile);
} else {
  const { replay } = await import("./replay.mjs");
  const tools = ["style", "recipe", "build", "browser", "port"];
  const selected = tasks.filter(t => !t.accept && (!args.tools || tools.includes(t.id)));
  if (!selected.length) throw new Error("Choose a probe or run with --astra");
  await replay(selected, args.tools ? resolve(args.tools) : root);
}

function saveProfile(dir, files) {
  mkdirSync(dir, { mode: 0o700 });
  for (const [path, text] of Object.entries(files)) {
    const dest = join(dir, path);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, text, { flag: "wx", mode: 0o600 });
  }
}

function loadProfile(dir, without = args["no-skill"], resources = Boolean(args.resources)) {
  const files = {};
  const load = path => files[path] = read(join(dir, path));
  const system = load("evals/fleet/system.md");
  const agents = load("AGENTS.md");
  const claude = load("CLAUDE.md");
  const config = JSON.parse(load("evals/fleet/tools.json"));
  const name = config.skill;
  if (typeof name !== "string" || !/^[a-z0-9][a-z0-9-]*$/.test(name) || ![system, agents, claude, config.select, config.direct, config.read].every(s => s?.trim())) {
    throw new Error("Invalid profile");
  }
  const tools = [];
  const skillPath = ".agents/skills/" + name + "/SKILL.md";
  if (!without) {
    const skill = load(skillPath);
    const header = parse(skill.match(/^---\r?\n([\s\S]+?)\r?\n---/)?.[1] ?? "");
    if (header?.name !== name || !header.description?.trim() || header["disable-model-invocation"]) {
      throw new Error("Expected a discoverable automatic skill named " + name);
    }
    tools.push({ type: "function", name: "read_skill", description: [config.read, name, header.description].join("\n"),
      inputSchema: objectSchema("name", { type: "string", enum: [name] }) });
  }
  const context = resources && loadResources(dir, files, skillPath);
  if (context) {
    if (context.linked.length) tools[0].description += "\nIncludes the linked local instructions.";
    tools.push({ type: "function", name: "read_config",
      description: "Look up environment variable names used by a project source file. Check the relevant file before naming a setting. Values are unavailable.",
      inputSchema: objectSchema("path", { type: "string", enum: Object.keys(context.catalog) }) });
  }
  const call = (tool, params) => {
    const record = path => ({ path, hash: hash(files[path]) });
    if (tool === "read_config" && context && Object.hasOwn(context.catalog, params?.path)) {
      return { ok: true, text: JSON.stringify(context.catalog[params.path]), record: record(context.index) };
    }
    if (tool !== "read_skill" || without || params?.name !== name) throw new Error("Unrecognised tool call");
    const linked = context ? context.linked : [];
    const text = [files[skillPath], ...linked.map(path => path + "\n" + files[path])].join("\n");
    return { ok: true, text, record: { ...record(skillPath), ...(linked.length ? { guides: linked.map(record) } : {}) } };
  };
  return { files, system, config, tools, call, agents, claude: claude.replace(/^@AGENTS\.md\s*$/m, () => agents) };
}

function objectSchema(key, value) {
  return { type: "object", properties: { [key]: value }, required: [key], additionalProperties: false };
}
function integer(s, upper) {
  const n = Number(s);
  if (!Number.isInteger(n) || n < 1 || n > upper) throw new Error("Expected an integer from 1 to " + upper);
  return n;
}
function trialInput(t, env, round, effort) {
  const seed = parseInt(hash(t.id).slice(0, 7), 16);
  const order = label.map((_, i) => (i + seed + round) % 3);
  if (seed % 2) order.reverse();
  const prompt = t.accept ? t.task : [t.task, ...order.map((i, p) => label[p] + ". " + t.choices[i])].join("\n");
  const instructions = (t.host === "claude" ? env.claude : env.agents) + "\n\n" + (t.accept ? env.config.direct : env.config.select);
  const schema = objectSchema("answer", t.accept ? { type: "string" } : { type: "string", enum: label });
  const input = { prompt, instructions, schema, effort, system: env.system, tools: env.tools };
  return { input, order };
}

async function run(env) {
  if (!args.out) throw new Error("Give --out a new private directory");
  const rounds = integer(args.trials ?? 3, 30);
  const jobs = integer(args.jobs ?? 3, 8);
  const effort = args.effort ?? "low";
  if (!["low", "medium", "high", "xhigh"].includes(effort)) throw new Error("Unknown effort");
  const cli = execFileSync("codex", ["--version"], { encoding: "utf8" }).trim();
  const hashes = Object.fromEntries(Object.entries(env.files).map(([k, s]) => [k, hash(s)]));
  const runner = ["run.mjs", "astra.mjs", "report.mjs", "resources.mjs"].map(file => hash(read(join(root, "evals/fleet", file))));
  const manifest = { digest, rounds, jobs, effort, model, cli, host: hostname(), runner, hashes,
    skill: !args["no-skill"], resources: Boolean(args.resources), tools: env.tools, created: new Date().toISOString() };
  mkdirSync(args.out, { mode: 0o700 });
  saveProfile(join(args.out, "profile"), env.files);
  writeFileSync(join(args.out, "manifest.json"), JSON.stringify(manifest, null, 2));
  writeFileSync(join(args.out, "cases.json"), JSON.stringify(tasks, null, 2));
  const work = Array.from({ length: rounds }, (_, round) => tasks.map(t => ({ t, round }))).flat();
  let errors = 0;
  async function worker() {
    while (work.length && errors < 3) {
      const { t, round } = work.shift();
      const { input, order } = trialInput(t, env, round, effort);
      const { prompt } = input;
      const start = Date.now();
      const result = await ask({ ...input, call: env.call });
      const row = { id: t.id, round, order, prompt, input: hash(JSON.stringify(input)), ms: Date.now() - start, ...result };
      if (row.error) errors++;
      appendFileSync(join(args.out, "trials.jsonl"), JSON.stringify(row) + "\n");
      console.log(round + 1, t.id, row.error ?? "completed", row.ms);
    }
  }
  await Promise.all(Array.from({ length: jobs }, worker));
  if (errors) process.exitCode = 1;
}
