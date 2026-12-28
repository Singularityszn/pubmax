import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

import { fileState } from "./fileState.mjs";

type States = [file: string, state: string][];
type Record = { key: string; inputs: States; outputs: States };

// What a builder reads besides files. The slim builder drops prices by age, so an hour bounds its answer.
const ENV = ["NODE_ENV", "SOURCE_DATE_EPOCH", "PUBMAX_BUILD_COMMIT_SHA", "GITHUB_SHA", "NEXT_PUBLIC_SW_VERSION", "VERCEL_GIT_COMMIT_SHA", "VERCEL_DEPLOYMENT_ID", "TZ"];
const HOUR = 3_600_000;

function outputStates(outputs: string[]): States {
  return outputs.flatMap((output) => {
    const file = path.resolve(output);
    const state = fileState(file);
    if (!state.startsWith("dir:")) return [[file, state]];
    return state.slice(4).split("\n").map((name): [string, string] => {
      const child = path.join(file, name);
      return [child, fileState(child)];
    });
  });
}

/** Another run in this checkout is building: its late write could land on the output that this run records. */
function anotherBuild(directory: string, record: string): boolean {
  return readdirSync(directory).some((name) => {
    const [, pid] = name.startsWith(`${record}.`) ? (/\.(\d+)\.inputs$/.exec(name) ?? []) : [];
    if (!pid || Number(pid) === process.pid) return false;
    try {
      process.kill(Number(pid), 0);
      return true;
    } catch {
      rmSync(path.join(directory, name), { force: true });
      return false;
    }
  });
}

/**
 * Runs a data builder, or keeps its last output while every file it read and every file it wrote is unchanged.
 * The builder names its own inputs (scripts/lib/traceInputs.mjs), so a new import or data file needs no entry here.
 * CI always builds.
 */
export function buildOnce(
  args: string[],
  outputs: string[],
  env: { [name: string]: string } = {},
  stdio: "pipe" | "inherit" = "pipe",
): void {
  const root = process.cwd();
  const childEnv = { ...process.env, ...env };
  const key = JSON.stringify([
    root, process.version, args, env, ENV.map((name) => process.env[name] ?? null), Math.floor(Date.now() / HOUR),
    fileState(path.resolve("node_modules/.package-lock.json")),
  ]);
  const directory = path.resolve("node_modules/.cache/test-data");
  const file = path.join(directory, `${createHash("sha256").update(JSON.stringify([root, args])).digest("hex").slice(0, 16)}.json`);

  if (!process.env.CI) {
    try {
      const last = JSON.parse(readFileSync(file, "utf8")) as Record;
      if (last.key === key && last.inputs.length > 0
        && last.inputs.every(([input, state]) => fileState(input) === state)
        && JSON.stringify(outputStates(outputs)) === JSON.stringify(last.outputs)) return;
    } catch {
      // No usable record: build.
    }
  }

  mkdirSync(directory, { recursive: true });
  const report = `${file}.${process.pid}.inputs`;
  writeFileSync(report, "[]");
  try {
    const shared = anotherBuild(directory, path.basename(file));
    execFileSync(process.execPath, ["--import", "./scripts/lib/traceInputs.mjs", ...args], {
      cwd: root,
      env: { ...childEnv, PUBMAX_TRACE_INPUTS: report },
      stdio,
    });
    if (shared) return;
    const written = outputs.map((output) => path.resolve(output));
    const inputs = (JSON.parse(readFileSync(report, "utf8")) as States)
      .filter(([input]) => !written.some((output) => input === output || input.startsWith(output + path.sep)));
    writeFileSync(report, JSON.stringify({ key, inputs, outputs: outputStates(outputs) } satisfies Record));
    renameSync(report, file);
  } finally {
    rmSync(report, { force: true });
  }
}
