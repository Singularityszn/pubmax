// NOTHING TOLD ANYBODY WHEN PRODUCTION WAS DOWN.
//
// Launch plan R3 (docs/plans/LAUNCH_PLAN_2026-11-01.md, section 6) found no
// uptime monitor at all. `.github/workflows/uptime.yml` asks /api/health and
// /api/version every five minutes through `scripts/ci/uptime-check.mjs`, asks a
// failed route once more, and fails the run only when a route failed twice, so
// `.github/workflows/alert-on-failure.yml` posts a real outage and not a
// dropped packet. These pins hold four things: the origin coming from the one
// constant the app reads, the two-strike rule, a log that never prints a body
// or a value the network chose, and a watch that stops at the first outage.
// The workflow lint (scripts/ci/workflow-ops-policy.mjs) holds the job shape.

import { describe, expect, it, vi } from "vitest";

import { defined } from "@/__tests__/helpers/defined";
import { PRODUCTION_SITE_ORIGIN } from "@/lib/siteUrlConfig.mjs";
import {
  UPTIME_CHECK_INTERVAL_MS,
  UPTIME_PROBES,
  UPTIME_WATCH_MS,
  runUptimeCheck,
  runUptimeWatch,
} from "@/scripts/ci/uptime-check.mjs";

type Answer = { status: number; body?: string | null; headers?: Record<string, string> };
type Script = Record<string, Array<Answer | Error>>;

/** A fetch that answers each path from its own queue, in order, and records every call. */
function scriptedFetch(script: Script) {
  const queues = new Map(Object.entries(script).map(([path, answers]) => [path, [...answers]]));
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fetchImpl = vi.fn(async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input);
    calls.push({ url, init });
    const queue = defined(queues.get(new URL(url).pathname), `answers for ${url}`);
    const next = defined(queue.shift(), `another answer for ${url}`);
    if (next instanceof Error) throw next;
    return new Response(next.body ?? null, { status: next.status, headers: next.headers });
  });
  return { fetchImpl: fetchImpl as unknown as typeof fetch, calls };
}

const healthy = (id = "dpl_launch1"): Answer => ({
  status: 200,
  body: JSON.stringify({ ok: true, deploymentId: id, database: "ok" }),
});
const versionOk = (id = "dpl_launch1"): Answer => ({
  status: 200,
  body: JSON.stringify({ ok: true, deploymentId: id, gitCommitSha: "a".repeat(40) }),
});
const databaseDown: Answer = {
  status: 503,
  body: JSON.stringify({ error: "Something went wrong. Try again.", code: "DATABASE_UNAVAILABLE", ok: false }),
};

async function run(script: Script) {
  const { fetchImpl, calls } = scriptedFetch(script);
  const sleep = vi.fn<(ms: number) => Promise<void>>(async () => {});
  const lines: string[] = [];
  const exitCode = await runUptimeCheck({ fetchImpl, sleep, log: (line) => lines.push(line) });
  return { exitCode, calls, sleep, lines, output: lines.join("\n") };
}

describe("the check", () => {
  it("asks the two routes on the canonical origin, by GET, with no credential and no redirect", async () => {
    const { exitCode, calls, sleep, output } = await run({
      "/api/health": [healthy()],
      "/api/version": [versionOk()],
    });
    expect(exitCode).toBe(0);
    expect(sleep).not.toHaveBeenCalled();
    expect(calls.map((call) => call.url).sort()).toEqual(
      UPTIME_PROBES.map((probe) => `${PRODUCTION_SITE_ORIGIN}${probe.path}`).sort(),
    );
    expect(UPTIME_PROBES.map((probe) => probe.path)).toEqual(["/api/health", "/api/version"]);
    for (const { init } of calls) {
      expect(init.method).toBe("GET");
      expect(init.redirect).toBe("manual");
      expect(init.signal).toBeInstanceOf(AbortSignal);
      const headers = new Headers(init.headers);
      expect(headers.has("authorization")).toBe(false);
      expect(headers.has("cookie")).toBe(false);
    }
    expect(output).toContain("UP /api/health: 200");
    expect(output).toContain("deployment dpl_launch1");
    expect(output).toContain("Production is up.");
    expect(output).not.toContain("::error");
  });

  it("calls two failures in a row down, fails the run, and points at the database", async () => {
    const { exitCode, lines } = await run({
      "/api/health": [databaseDown, databaseDown],
      "/api/version": [versionOk()],
    });
    expect(exitCode).toBe(1);
    const error = defined(lines.find((line) => line.startsWith("::error ")), "the error line");
    expect(error).toMatch(/^::error title=Production is down::\/api\/health failed twice, 30 s apart: answered 503, then answered 503\.$/);
    expect(lines).toContain("Production is down: /api/health.");
    expect(lines.at(-1)).toBe("The site answers but its database does not. Read the Supabase dashboard first.");
  });

  it("never prints a body, and never a value the network chose that could be a workflow command", async () => {
    const { exitCode, output } = await run({
      "/api/health": [
        { status: 500, body: "secret-token-in-a-stack-trace" },
        { status: 200, body: JSON.stringify({ ok: true, database: "ok", deploymentId: "::add-mask::dpl" }) },
      ],
      "/api/version": [
        { status: 200, body: JSON.stringify({ ok: true, deploymentId: "dpl_x\n::error::forged" }) },
      ],
    });
    expect(exitCode).toBe(0);
    expect(output).not.toContain("secret-token");
    expect(output).not.toContain("add-mask");
    expect(output).not.toContain("forged");
    for (const line of output.split("\n")) {
      if (line.startsWith("::")) expect(line).toMatch(/^::warning title=Production answered on the retry::/);
    }
    expect(output.split("\n")[0]).toBe(`Checking ${PRODUCTION_SITE_ORIGIN}.`);
  });
});

describe("the watch", () => {
  async function watch(script: Script, watchMs = UPTIME_WATCH_MS) {
    const { fetchImpl, calls } = scriptedFetch(script);
    let clock = Date.UTC(2026, 11, 27, 3, 0);
    const sleeps: number[] = [];
    const lines: string[] = [];
    const exitCode = await runUptimeWatch({
      fetchImpl,
      watchMs,
      now: () => clock,
      sleep: async (ms) => {
        sleeps.push(ms);
        clock += ms;
      },
      log: (line) => lines.push(line),
    });
    return { exitCode, calls, sleeps, lines };
  }

  it("checks every five minutes and ends green when the watch is over", async () => {
    const checks = UPTIME_WATCH_MS / UPTIME_CHECK_INTERVAL_MS + 1;
    const { exitCode, calls, sleeps, lines } = await watch({
      "/api/health": Array.from({ length: checks }, () => healthy()),
      "/api/version": Array.from({ length: checks }, () => versionOk()),
    });
    expect(exitCode).toBe(0);
    expect(calls).toHaveLength(2 * checks);
    expect(sleeps).toEqual(Array.from({ length: checks - 1 }, () => UPTIME_CHECK_INTERVAL_MS));
    expect(lines[0]).toBe("Check at 2026-12-27T03:00:00.000Z.");
  });

  it("stops at the first check that says down, so the failed run can alert at once", async () => {
    const { exitCode, sleeps, lines } = await watch({
      "/api/health": [healthy(), databaseDown, databaseDown],
      "/api/version": [versionOk(), versionOk()],
    });
    expect(exitCode).toBe(1);
    expect(sleeps).toEqual([UPTIME_CHECK_INTERVAL_MS, 30_000]);
    expect(lines).toContain("Production is down: /api/health.");
  });
});
