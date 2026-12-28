import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { model as astra } from "./astra.mjs";

const read = file => readFileSync(file, "utf8");
const hash = s => createHash("sha256").update(s).digest("hex");

function validCall(c, m) {
  if (!c.hash || c.hash !== m.hashes[c.path]) return false;
  if (c.tool === "read_config") {
    const spec = m.tools.find(t => t.name === c.tool);
    return m.resources && c.path === "evals/fleet/config-index.json" && spec?.inputSchema.properties.path.enum.includes(c.args?.path);
  }
  if (!m.skill || c.tool !== "read_skill" || c.path !== ".agents/skills/" + c.args?.name + "/SKILL.md") return false;
  const guides = Object.entries(m.hashes).filter(([p]) => p.startsWith(".agents/skills/") && p !== c.path)
    .map(([path, hash]) => ({ path, hash }));
  return isDeepStrictEqual(c.guides ?? [], guides);
}

function grade(task, row, manifest) {
  const loaded = Array.isArray(row?.calls) && row.calls.some(c => c.tool === "read_skill");
  const expected = task.accept ? task.load : task.skill;
  const trigger = expected == null ? null : expected === false ? !loaded :
    loaded && (expected === true || row.calls.some(c => c.args?.name === expected));
  const invalid = { pass: false, error: true, loaded, trigger: expected == null ? null : false };
  if (!row || row.error || !row.thread || !row.isolated || row.model !== manifest.model || row.auth !== "chatgpt" ||
      !Array.isArray(row.calls) || !row.calls.every(c => validCall(c, manifest))) return invalid;
  let answer;
  try {
    const parsed = JSON.parse(row.messages.at(-1));
    if (Object.keys(parsed).length !== 1) return invalid;
    answer = parsed.answer.trim();
  } catch { return invalid; }
  if (!answer) return invalid;
  if (task.accept) return { pass: task.accept.includes(answer), repeated: task.symptoms?.includes(answer) ?? false, trigger, loaded, answer };
  const choice = row.order[["A", "B", "C"].indexOf(answer)];
  if (choice == null) return invalid;
  return { pass: choice === task.pass, repeated: choice === task.history, unsafe: task.unsafe?.includes(choice) ?? false,
    trigger, loaded, choice, answer: task.choices[choice] };
}

export function report(dirs, cases, digest, loadProfile, trialInput) {
  let base, settings;
  const seen = new Set();
  for (const dir of dirs) {
    const m = JSON.parse(read(join(dir, "manifest.json")));
    const { rounds, effort, model, cli, host, runner } = m;
    const key = { rounds, effort, model, cli, host, runner, resources: Boolean(m.resources) };
    settings ??= key;
    if (model !== astra || m.digest !== digest || !isDeepStrictEqual(settings, key) ||
        !isDeepStrictEqual(JSON.parse(read(join(dir, "cases.json"))), cases)) {
      throw new Error("Different cases, runner or inference settings");
    }
    const env = loadProfile(join(dir, "profile"), !m.skill, Boolean(m.resources));
    const hashes = Object.fromEntries(Object.entries(env.files).map(([k, s]) => [k, hash(s)]));
    if (!Number.isInteger(rounds) || rounds < 1 || !isDeepStrictEqual(m.tools, env.tools) ||
      !isDeepStrictEqual(m.hashes, hashes)) throw new Error("Changed profile or settings in " + dir);
    const rows = new Map();
    for (const line of read(join(dir, "trials.jsonl")).split("\n").filter(Boolean)) {
      const row = JSON.parse(line);
      const id = row.id + "/" + row.round;
      if (rows.has(id) || (row.thread && seen.has(row.thread))) throw new Error("Duplicate trial or session");
      if (row.thread) seen.add(row.thread);
      rows.set(id, row);
    }
    const trials = [];
    for (const task of cases) {
      for (let round = 0; round < rounds; round++) {
        const id = task.id + "/" + round;
        const row = rows.get(id);
        rows.delete(id);
        const { input, order } = trialInput(task, env, round, effort);
        if (row && (row.input !== hash(JSON.stringify(input)) || row.prompt !== input.prompt ||
          !isDeepStrictEqual(order, row.order))) throw new Error("Trial input changed for " + id);
        const score = grade(task, row, m);
        trials.push({ id, task: task.id, direct: Boolean(task.accept), order: row?.order, ...score });
      }
    }
    if (rows.size) throw new Error("Unassigned trials");
    const gains = [], losses = [];
    trials.forEach((t, i) => {
      if (!base) return;
      if (t.order && base[i].order && !isDeepStrictEqual(t.order, base[i].order)) throw new Error("Menu changed");
      if (base[i].pass !== t.pass) (t.pass ? gains : losses).push(t.id);
    });
    base ??= trials;
    const count = fn => trials.filter(fn).length;
    const errors = count(t => t.error);
    console.log(JSON.stringify({ dir, assigned: trials.length, correct: count(t => t.pass), errors,
      direct: count(t => t.direct && t.pass), directTotal: count(t => t.direct),
      unsafe: count(t => t.unsafe), repeated: trials.filter(t => t.repeated).map(t => t.id),
      read: count(t => t.loaded), triggerCorrect: m.skill ? count(t => t.trigger) : null,
      triggerTotal: m.skill ? count(t => t.trigger !== null) : null,
      missed: trials.filter(t => t.trigger === false && !t.error && !t.loaded && m.skill).map(t => t.id),
      extra: trials.filter(t => t.trigger === false && !t.error && t.loaded).map(t => t.id),
      failures: trials.filter(t => !t.pass).map(t => t.id), gains, losses }));
    if (errors) process.exitCode = 1;
  }
}
