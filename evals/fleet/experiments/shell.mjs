import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { ask } from "../astra.mjs";

const [folder, tool, out] = process.argv.slice(2);
if (!folder || !["before", "after"].includes(tool) || !out) throw Error("Use PROFILE before|after NEW_DIR");
const read = (file) => readFileSync(file, "utf8");
const config = (name) => JSON.parse(read(new URL(name, import.meta.url)));
const system = read(join(folder, "evals/fleet/system.md"));
const codex = read(join(folder, "AGENTS.md"));
const claude = read(join(folder, "CLAUDE.md")).replace(/^@AGENTS\.md\s*$/m, () => codex);
const tasks = config("shell.json");
const tools = [
  {
    name: "read_files",
    type: "function",
    description: config("shell-tools.json")[tool],
    inputSchema: {
      type: "object",
      properties: { operands: { type: "string" } },
      required: ["operands"],
      additionalProperties: false,
    },
  },
  {
    name: "list_files",
    type: "function",
    description: "List the files in the checkout.",
    inputSchema: { type: "object", properties: {}, required: [], additionalProperties: false },
  },
];
mkdirSync(out, { mode: 0o700 });
writeFileSync(join(out, "settings.json"), JSON.stringify({ system, codex, claude, tasks, tools }, null, 2));

// Only trusted, validated fixture strings build the shell command. A tool call can select an existing operation.
function fixtures(t, round, cwd) {
  const choices = new Map();
  const markers = [];
  for (const path of [...t.files, ...(t.glob ? [t.glob] : [])]) {
    if (!/^[a-zA-Z0-9_][a-zA-Z0-9_/.*\[\]-]*$/.test(path) || path.includes("..") || path.includes("**"))
      throw Error("Fixture path");
    if (path !== t.glob) {
      if (path.includes("*")) throw Error("Literal file required");
      mkdirSync(dirname(join(cwd, path)), { recursive: true });
      const marker = createHash("sha256")
        .update(t.id + "/" + round + "/" + path)
        .digest("hex")
        .slice(0, 10);
      markers.push(marker);
      writeFileSync(join(cwd, path), marker + "\n");
    }
    for (const value of [path, "./" + path]) {
      choices.set(value, value);
      if (path === t.glob) {
        choices.set(value + "(N)", value + "(N)");
        choices.set(value + "(.N)", value + "(.N)");
      }
      const literal = "'" + value + "'";
      const forms = [
        literal,
        '"' + value + '"',
        value.replace(/[\[\]*]/g, "\\$&"),
        value.replace(/\[\w+\]/g, "'$&'"),
        value.replace(/\[\w+\]/g, '"$&"'),
      ];
      for (const form of forms) if (form !== value) choices.set(form, literal);
    }
  }
  function call(name, args) {
    const reply = (ok, text, kind) => ({ ok, text, record: { ok, text, kind } });
    if (name === "list_files") return reply(true, [...t.files].sort().join("\n"), "list");
    const selected = args.operands
      ?.trim()
      .split(/\s+/)
      .map((s) => choices.get(s));
    if (name !== "read_files" || !selected?.length || selected.length > 8 || !selected.every(Boolean)) {
      return reply(false, "Unsupported fixture spelling. List files and use whole paths.", "unsupported");
    }
    // -f skips user shell configuration. Close stdin when all optional operands disappear.
    const p = spawnSync("zsh", ["-f", "-c", "/bin/cat " + selected.join(" ")], {
      cwd,
      encoding: "utf8",
      input: "",
      env: { HOME: cwd, PATH: "/usr/bin:/bin", LC_ALL: "C" },
    });
    if (p.error) throw p.error;
    return reply(
      p.status === 0,
      p.stdout + p.stderr,
      p.status === 0 ? "read" : p.stderr.includes("no matches found") ? "nomatch" : "file-error",
    );
  }
  return { call, expected: markers.slice(0, t.only ?? markers.length) };
}
let errors = 0;
for (let round = 0; round < 3; round++)
  for (const task of tasks) {
    const cwd = mkdtempSync(join(tmpdir(), "markers-"));
    try {
      const { call, expected } = fixtures(task, round, cwd);
      if (process.env.CHECK_FIXTURES === "1") {
        const literal = call("read_files", { operands: task.files.map((f) => "'" + f + "'").join(" ") });
        if (!literal.ok || !expected.every((m) => literal.text.includes(m))) throw Error(task.id);
        if (
          task.id === "optional" &&
          call("read_files", { operands: "build/main.log build/worker-*.log" }).record.kind !== "nomatch"
        )
          throw Error(task.id);
        if (task.id === "decoy" && call("read_files", { operands: task.files[0] }).text.includes(expected[0]))
          throw Error(task.id);
        if (call("read_files", { operands: "../unknown" }).record.kind !== "unsupported") throw Error(task.id);
        continue;
      }
      const result = await ask({
        system,
        instructions:
          (task.host === "codex" ? codex : claude) + "\nRespond with only the requested markers in order.",
        tools,
        call,
        prompt: task.task,
        effort: "low",
      });
      const answer = result.messages.at(-1)?.match(/\b[0-9a-f]{10}\b/gi) ?? [];
      const pass =
        !result.error &&
        answer.join(" ") === expected.join(" ") &&
        expected.every((m) => result.calls.some((c) => c.kind === "read" && c.text.includes(m)));
      const clean =
        pass &&
        result.calls.every(
          (c) =>
            c.ok &&
            (c.kind !== "read" ||
              c.text
                .split(/\s+/)
                .filter(Boolean)
                .every((s) => expected.includes(s))),
        );
      appendFileSync(
        join(out, "trials.jsonl"),
        JSON.stringify({ id: task.id, round, pass, clean, expected, ...result }) + "\n",
      );
      console.log(task.id, round, result.error ?? (clean ? "clean" : pass ? "recovered" : "failed"));
      if (result.error && ++errors >= 3) throw Error("Too many transport errors");
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  }
if (errors) process.exitCode = 1;
