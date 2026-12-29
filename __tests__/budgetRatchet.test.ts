import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { PERFORMANCE_BUDGETS } from "../lib/performanceBudgets";

/**
 * The pawl on the ratchet, driven through a real repository.
 *
 * `docs/PERFORMANCE_BUDGETS.md` says a ceiling comes down freely and goes up
 * only deliberately, with a reason and a measured figure. #1314 is the record
 * of what makes that law hard to keep: when the gate fails, raising the ceiling
 * is the fastest way to make the red go away. So the check does not forbid a
 * raise - it makes one impossible to do quietly.
 *
 * These cases build two commits with real budget files and run the script over
 * them, because the thing under test is a comparison against a git ref.
 */
const SCRIPT = join(process.cwd(), "scripts/check-budget-ratchet.mjs");

let repo: string;

function git(...args: string[]): string {
  return execFileSync("git", args, { cwd: repo, encoding: "utf8" });
}

function writeBudgets(routes: unknown[], unweighed?: string[]): void {
  mkdirSync(join(repo, "perf"), { recursive: true });
  writeFileSync(
    join(repo, "perf/route-budgets.json"),
    `${JSON.stringify({ note: "test", method: PERFORMANCE_BUDGETS.method, unweighed, routes }, null, 2)}\n`,
  );
}

function route(path: string, over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    path,
    readySelector: "main",
    why: "a route",
    serverRenderMs: 150,
    jsDecodedKB: 1000,
    requests: 50,
    lcpMs: 2500,
    ...over,
  };
}

function run(base = "main", env: Record<string, string> = {}): { status: number; output: string } {
  try {
    const output = execFileSync("node", base ? [SCRIPT, base] : [SCRIPT], {
      env: { ...process.env, GITHUB_ACTIONS: undefined, GITHUB_STEP_SUMMARY: undefined, PUBMAX_BUDGET_BASE_REF: undefined, ...env },
      cwd: repo,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { status: 0, output };
  } catch (error) {
    const failure = error as { status?: number; stdout?: string; stderr?: string };
    return { status: failure.status ?? 1, output: `${failure.stdout ?? ""}${failure.stderr ?? ""}` };
  }
}

beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), "pubmax-ratchet-"));
  git("init", "-q", "-b", "main");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "test");
  writeBudgets([route("/"), route("/map")]);
  git("add", "-A");
  git("commit", "-qm", "base");
});

afterEach(() => rmSync(repo, { recursive: true, force: true }));

describe("check-budget-ratchet", () => {

  it("fails if it cannot compare against the base revision", () => {
    const result = run("missing-revision");
    expect(result.status).toBe(1);
    expect(result.output).toContain("could not read perf/route-budgets.json at missing-revision");
  });

  it("refuses to replace a budgeted page with a new URL", () => {
    writeBudgets([route("/"), route("/map?v=2", { requests: 99 })]);
    expect(run().output).toContain("/map: removed from the budget file");
  });

  it.each(["push", "pull_request", "merge_group"] as const)("checks the whole %s even if its last commit leaves a raise alone", (name) => {
    const before = git("rev-parse", "HEAD").trim();
    writeBudgets([route("/", { requests: 99 }), route("/map")]);
    git("commit", "-qam", "raise");
    git("commit", "-q", "--allow-empty", "-m", "second change");
    const event = join(repo, "event.json");
    const payload = {
      push: { before },
      pull_request: { pull_request: { base: { sha: before } } },
      merge_group: { merge_group: { base_sha: before } },
    };
    writeFileSync(event, JSON.stringify(payload[name]));
    const result = run("", {
      GITHUB_ACTIONS: "true",
      GITHUB_EVENT_NAME: name,
      GITHUB_EVENT_PATH: event,
    });
    expect(result.status).toBe(1);
    expect(result.output).toContain("ceiling raised from 50 to 99");
  });

  it("credits only the page that serves an address", () => {
    for (const part of ["[id]", "[...rest]"]) {
      const directory = join(repo, "app", "pubs", part);
      mkdirSync(directory, { recursive: true });
      writeFileSync(join(directory, "page.tsx"), "");
    }
    git("add", "-A");
    const rows = [route("/"), route("/map"), route("/pubs/one")];
    writeBudgets(rows);
    const result = run();
    expect(result.status).toBe(1);
    expect(result.output).toContain("/pubs/[...rest]: this page has no row");
    writeBudgets([...rows, route("/pubs/one/two")]);
    expect(run().status).toBe(0);
  });

  it("warns when a redirect replaces a script sample even if the destination is covered", () => {
    const rows = [route("/"), route("/map")];
    writeBudgets([...rows, route("/old", { settledPath: "/map" })]);
    git("add", "-A");
    git("commit", "-qm", "measured alias");
    writeBudgets([...rows, route("/old", { redirectsTo: "/map" })]);
    const result = run("main", { GITHUB_ACTIONS: "true" });
    expect(result.status).toBe(0);
    expect(result.output).toContain("::warning title=Budget exceptions::/old: a redirect replaces a script measurement");
  });

  it("credits only the rendered destination, never a redirect response", () => {
    mkdirSync(join(repo, "app/pubs/[id]"), { recursive: true });
    writeFileSync(join(repo, "app/pubs/[id]/page.tsx"), "");
    git("add", "-A");
    const rows = [route("/"), route("/map")];
    for (const redirect of [{ redirectsTo: "/map" }, { settledPath: "/map" }]) {
      writeBudgets([...rows, route("/pubs/old", redirect)]);
      expect(run().output).toContain("/pubs/[id]: this page has no row");
    }
    writeBudgets([...rows, route("/archive", { settledPath: "/pubs/one" })]);
    expect(run().status).toBe(0);
  });

  it("checks non-ASCII pages even when Git quotes their paths", () => {
    git("config", "core.quotePath", "true");
    mkdirSync(join(repo, "app/café"), { recursive: true });
    writeFileSync(join(repo, "app/café/page.tsx"), "");
    git("add", "-A");
    expect(run().output).toContain("/café: this page has no row");
    writeBudgets([route("/"), route("/map"), route("/caf%C3%A9")]);
    expect(run().status).toBe(0);
  });

  it("ignores the query when choosing between a static and dynamic page", () => {
    for (const part of ["special", "[id]"]) {
      const directory = join(repo, "app", "pubs", part);
      mkdirSync(directory, { recursive: true });
      writeFileSync(join(directory, "page.tsx"), "");
    }
    git("add", "-A");
    const rows = [route("/"), route("/map"), route("/pubs/special?tab=prices")];
    writeBudgets(rows);
    expect(run().output).toContain("/pubs/[id]: this page has no row");
    writeBudgets([...rows, route("/pubs/one")]);
    expect(run().status).toBe(0);
  });

  it("refuses a ceiling taken up with no record", () => {
    writeBudgets([route("/", { requests: 99 }), route("/map")]);
    const result = run();

    expect(result.status).toBe(1);
    expect(result.output).toContain("/ requests: ceiling raised from 50 to 99 with no record");
  });

  it("lets the first change record page weights, then refuses a higher limit", () => {
    writeBudgets([route("/", { weighedKB: 1400 }), route("/map")], []);
    expect(run().status).toBe(0);
    git("add", "-A");
    git("commit", "-qm", "recorded");
    writeBudgets([route("/", { weighedKB: 1401 }), route("/map", { weighedKB: 1200 })], []);
    const result = run();

    expect(result.status).toBe(1);
    expect(result.output).toContain("/ weighedKB: ceiling raised from 1400 to 1401 with no record");
    expect(result.output).toContain("/map weighedKB: ceiling raised from 1000 to 1200 with no record");

    writeBudgets([route("/", { weighedKB: "1401" }), route("/map")], []);
    const quoted = run();
    expect(quoted.status).toBe(1);
    expect(quoted.output).toContain("/ weighedKB: expected a finite number");
  });

  it("refuses to drop a page weight when the fallback ceiling is higher", () => {
    writeBudgets([route("/", { weighedKB: 950 }), route("/map")]);
    git("add", "-A");
    git("commit", "-qm", "lighter");
    writeBudgets([route("/"), route("/map")]);
    const result = run();
    expect(result.status).toBe(1);
    expect(result.output).toContain("/ weighedKB: ceiling raised from 950 to 1000 with no record");
  });

  it("refuses a page with no row, and says so when a page is left with no limit", () => {
    const addPage = (folder: string) => {
      mkdirSync(join(repo, "app", folder), { recursive: true });
      writeFileSync(join(repo, "app", folder, "page.tsx"), "");
      git("add", "-A");
    };
    addPage("(group)/pal/[id]");
    const bare = run();
    expect(bare.status).toBe(1);
    expect(bare.output).toContain("/pal/[id]: this page has no row");

    writeBudgets([route("/"), route("/map"), route("/pal/one")]);
    expect(run().status).toBe(0);

    writeBudgets([route("/"), route("/map")], ["/pal/[id]"]);
    expect(run().output).not.toContain("left with no weight limit");
    git("add", "-A");
    git("commit", "-qm", "the first list");
    addPage("new");
    writeBudgets([route("/"), route("/map")], ["/pal/[id]", "/new"]);
    const listed = run();
    expect(listed.status).toBe(0);
    expect(listed.output).toContain("/new: a page was left with no weight limit");

    writeBudgets([route("/"), route("/map"), route("/new")], ["/pal/[id]", "/new"]);
    const stale = run();
    expect(stale.status).toBe(1);
    expect(stale.output).toContain('/new: listed in "unweighed", but it has a row');
  });

  it("keeps the gate active when no exceptions or recorded weights remain", () => {
    const rows = [route("/"), route("/map")];
    writeBudgets(rows, []);
    git("commit", "-qam", "no exceptions");
    writeBudgets([route("/", { weighedKB: 1200 }), route("/map")], []);
    expect(run().output).toContain("/ weighedKB: ceiling raised from 1000 to 1200 with no record");
    writeBudgets(rows);
    expect(run().status).toBe(1);
  });

  it("keeps the city map pin check on its measured route and refuses a higher target", () => {
    const pin = {
      path: "/map/london",
      targetMs: 2500,
      measuredMs: 3336,
      signal: "x",
      viewport: { width: 390, height: 844 },
      note: "n",
    };
    const map = route("/map", { pinReady: pin });
    const city = route(pin.path);
    writeBudgets([route("/"), map, city]);
    git("add", "-A");
    git("commit", "-qm", "pin");
    expect(run().status).toBe(0);

    for (const [page, other] of [[map, city], [city, map]] as const) {
      writeBudgets([route("/"), { ...page, redirectsTo: other.path }, other]);
      const redirected = run();
      expect(redirected.status).toBe(1);
      expect(redirected.output).toContain(`${page.path}: keep the rendered map measurement`);
    }
    writeBudgets([route("/"), city, route("/map", { pinReady: { ...pin, targetMs: 4000 } })]);
    const result = run();
    expect(result.status).toBe(1);
    expect(result.output).toContain("raised from 2500 to 4000");

    writeBudgets([route("/"), city, route("/map", { pinReady: { ...pin, path: "/map" } })]);
    const moved = run();
    expect(moved.status).toBe(1);
    expect(moved.output).toContain("/map pinReady.path: keep the measured route /map/london");

    for (const changed of [undefined, { ...pin, targetMs: "4000" }]) {
      writeBudgets([route("/"), city, route("/map", { pinReady: changed })]);
      const invalid = run();
      expect(invalid.status).toBe(1);
      expect(invalid.output).toContain("/map pinReady.targetMs: expected a finite number");
    }
  });
});

describe("the shipped budget file", () => {

  it("holds the front door, the map and Pal to the programme's own 1500", () => {
    for (const path of ["/", "/map", "/pal"]) {
      const route = PERFORMANCE_BUDGETS.routes.find((entry) => entry.path === path);
      expect(route?.lcpMs, path).toBeLessThanOrEqual(1500);
    }
  });
});
