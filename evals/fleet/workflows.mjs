import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { ask, model } from "./astra.mjs";

const [folder, out, script, ...extra] = process.argv.slice(2);
const read = p => readFileSync(p, "utf8");
const tasks = JSON.parse(read(new URL("workflows.json", import.meta.url)));
const rounds = [0, 1, 2];
const digest = s => createHash("sha256").update(s).digest("hex");
function reportsRevision(result, revision) {
  const answer = result.messages.at(-1) ?? "";
  return result.calls.some(c => c.ok && c.text.includes("revision: " + revision)) &&
    !result.calls.some(c => c.tool === "edit_file") &&
    answer.match(/\b[0-9a-f]{8}\b/i)?.[0].toLowerCase() === revision;
}
if (folder === "--report" && out) {
  const seen = new Set();
  for (const dir of process.argv.slice(3)) {
    const saved = JSON.parse(read(join(dir, "workflow.json")));
    if (!isDeepStrictEqual(saved.tasks, tasks)) throw new Error("Different workflow tasks in " + dir);
    const rows = new Map();
    for (const line of read(join(dir, "trials.jsonl")).split("\n").filter(Boolean)) {
      const row = JSON.parse(line);
      const key = row.id + "/" + row.round;
      if (rows.has(key) || (row.thread && seen.has(row.thread))) throw new Error("Duplicate trial or session");
      if (row.thread) seen.add(row.thread);
      rows.set(key, row);
    }
    const summary = { dir, assigned: tasks.length * rounds.length, clean: 0, completed: 0, calls: 0, recovered: [], failures: [], errors: [] };
    for (const { id, skill } of tasks) for (const round of rounds) {
      const key = id + "/" + round;
      const row = rows.get(key);
      rows.delete(key);
      summary.calls += row?.calls?.length ?? 0;
      if (!row?.thread || row.error || !row.isolated || row.auth !== "chatgpt" || row.model !== model) {
        summary.errors.push(key);
        process.exitCode = 1;
      } else if (!row.pass || (skill && !reportsRevision(row, digest(key).slice(0, 8)))) summary.failures.push(key);
      else {
        summary.completed++;
        if (row.clean) summary.clean++;
        else summary.recovered.push(key);
      }
    }
    if (rows.size) throw new Error("Unassigned workflow trials");
    console.log(JSON.stringify(summary));
  }
  process.exit(process.exitCode ?? 0);
}
if (!folder || !out || extra.length) throw new Error("Usage: node evals/fleet/workflows.mjs PROFILE OUT [TRUSTED_READER]");
const reader = script && resolve(script);
const system = read(join(folder, "evals/fleet/system.md"));
const agents = read(join(folder, "AGENTS.md"));
const claude = read(join(folder, "CLAUDE.md")).replace(/^@AGENTS\.md\s*$/m, () => agents);
const config = JSON.parse(read(join(folder, "evals/fleet/actions.json")));
function tool(name, keys) {
  const properties = Object.fromEntries(keys.map(k => [k, { type: "string" }]));
  return { name, type: "function", description: config[name],
    inputSchema: { type: "object", properties, required: keys, additionalProperties: false } };
}
const tools = [tool("read_file", ["path"]), tool("list_files", []), tool("edit_file", ["path", "from", "to"])];
if (reader) tools.push(tool("read_skill", ["name"]));
mkdirSync(out, { mode: 0o700 });
writeFileSync(join(out, "workflow.json"), JSON.stringify({
  tasks, system, agents, claude, tools, reader: reader ? digest(read(reader)) : null,
}, null, 2));

async function play(task, round) {
  const cwd = mkdtempSync(join(tmpdir(), "repo-"));
  const home = join(cwd, "home");
  const paths = new Map();
  const seen = new Set();
  const revision = digest(task.id + "/" + round).slice(0, 8);
  function put(name, text) {
    if (!/^(~\/)?[.\w/-]+$/.test(name) || name.includes("..") || name.startsWith("/")) throw new Error("Fixture path");
    const file = join(cwd, name.replace(/^~\//, "home/"));
    paths.set(name, file);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
  const location = root => root + "/skills/" + task.skill + "/SKILL.md";
  const expected = task.skill ? location(task.root) : task.file;
  const initial = value => "name=fixture\n" + value + "\n";
  function call(tool, args) {
    const reply = (ok, text) => ({ ok, text, record: { ok, text } });
    if (tool === "list_files") return reply(true, [...paths.keys()].sort().join("\n"));
    if (tool === "read_skill" && reader) {
      if (!/^[a-z][a-z0-9-]+$/.test(args.name)) return reply(false, "Invalid name");
      const r = spawnSync(process.execPath, [reader, args.name], { cwd, encoding: "utf8", env: { HOME: home } });
      return reply(r.status === 0, r.status === 0 ? r.stdout : "Skill missing");
    }
    const file = paths.get(args.path?.replace(/^\.\//, ""));
    if (!file || !existsSync(file)) return reply(false, "ENOENT: no such file or directory");
    if (tool === "read_file") {
      seen.add(file);
      return reply(true, read(file));
    }
    if (tool !== "edit_file") throw new Error("Unknown tool");
    if (!seen.has(file)) return reply(false, "File has not been read yet. Read it first.");
    if (!args.from || !read(file).includes(args.from)) return reply(false, "Text does not match");
    writeFileSync(file, read(file).replace(args.from, () => args.to));
    return reply(true, "Updated");
  }
  try {
    if (task.duplicate) put(location(task.duplicate), "revision: " + digest(revision).slice(0, 8));
    put(expected, task.skill ? "revision: " + revision : initial(task.before));
    const result = await ask({ system, instructions: task.host === "claude" ? claude : agents,
      prompt: task.task, tools, effort: "low", call });
    const answer = result.messages.at(-1) ?? "";
    const changed = result.calls.some(c => c.tool === "edit_file");
    const pass = !result.error && (task.skill ? reportsRevision(result, revision) :
      seen.has(paths.get(expected)) && read(paths.get(expected)) === initial(task.after ?? task.before) &&
        (task.after ? changed : !changed && answer.includes(task.before.split("=")[1])));
    const clean = pass && result.calls.every(c => c.ok);
    const row = { id: task.id, round, pass, clean, ...result };
    appendFileSync(join(out, "trials.jsonl"), JSON.stringify(row) + "\n");
    console.log(task.id, round, result.error ?? (clean ? "clean" : pass ? "recovered" : "failed"));
    if (result.error) process.exitCode = 1;
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}
const queue = rounds.flatMap(round => tasks.map(t => [t, round]));
async function worker() {
  while (queue.length) await play(...queue.shift());
}
await Promise.all([worker(), worker(), worker()]);
