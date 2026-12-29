#!/usr/bin/env node
// A budget is a ratchet, and this is the pawl.
//
// docs/PERFORMANCE_BUDGETS.md states the law: a ceiling comes DOWN whenever the
// measured figure has been comfortably below it, and goes UP only deliberately,
// in the commit that needs it, with the reason and a measured figure. Until now
// the second half was enforced by whoever happened to read the diff.
//
// The trap it exists to close is specific. When the gate fails, the fastest way
// to make the red go away is to raise the ceiling, and #1314 is the record of a
// gate failing on unchanged code and pushing an author toward exactly that move.
// So a raise is not forbidden here - forbidding it would make the law a lie the
// first time a route legitimately needs room - it is made impossible to do
// QUIETLY. A raise needs a `ceilingRaises` record on the route naming the
// metric, the figure it came from, the measured figure it goes to, and why.
// The record is checked against the base branch's actual ceiling, so it cannot
// be written from memory, and it stays in the file afterwards.
//
// Removing a route is a raise with no ceiling at all: an unmeasured route reads
// as a pass and never fails again. So that is refused too.
//
// Usage: node scripts/check-budget-ratchet.mjs [baseRef]

import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { getRouteRegex } from "next/dist/shared/lib/router/utils/route-regex.js";
import { sortPages } from "next/dist/shared/lib/router/utils/sortable-routes.js";

const BUDGET_FILE = "perf/route-budgets.json";
// `weighedKB` is the page weight check's own record of a page
// (docs/PERFORMANCE_BUDGETS.md, "The page weight check").
const METRICS = ["serverRenderMs", "jsDecodedKB", "requests", "lcpMs", "weighedKB"];
function fetchBase(ref) {
  const shallow = execFileSync("git", ["rev-parse", "--is-shallow-repository"], { encoding: "utf8" }).trim() === "true";
  execFileSync("git", ["fetch", "--no-tags", ...(shallow ? ["--depth=1"] : []), "origin", ref], { stdio: "ignore" });
}

function defaultBase() {
  if (process.env.GITHUB_ACTIONS !== "true") return "origin/main";
  const name = process.env.GITHUB_EVENT_NAME;
  if (name === "workflow_dispatch") {
    fetchBase("main");
    return "FETCH_HEAD";
  }
  // The first parent can contain earlier changes in this same batch.
  const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));
  const base = {
    push: event.before,
    pull_request: event.pull_request?.base?.sha,
    merge_group: event.merge_group?.base_sha,
  }[name];
  if (!/^[a-f0-9]{40}$/.test(base) || /^0+$/.test(base)) {
    throw new Error(`No valid base revision for ${name}`);
  }
  try {
    execFileSync("git", ["cat-file", "-e", `${base}^{commit}`], { stdio: "ignore" });
  } catch {
    fetchBase(base);
  }
  return base;
}
const baseRef = process.argv[2] ?? process.env.PUBMAX_BUDGET_BASE_REF ?? defaultBase();

function readBase() {
  try {
    const raw = execFileSync("git", ["show", `${baseRef}:${BUDGET_FILE}`], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    const base = JSON.parse(raw);
    if (!Array.isArray(base?.routes) || !base.routes.length) throw new Error("No base routes found");
    return base;
  } catch (error) {
    console.error(
      `[budget-ratchet] could not read ${BUDGET_FILE} at ${baseRef}.\n` +
        `  ${(error && error.message ? String(error.message) : String(error)).split("\n")[0]}`,
    );
    process.exit(1);
  }
}

// Every page the app serves, as its pattern: "app/(group)/a/[id]/page.tsx" is "/a/[id]".
// A parallel slot or an intercepting route shows another page and is not one of its own.
function pagePatterns() {
  const files = execFileSync("git", ["ls-files", "-z", "--", "app"], { encoding: "utf8" }).split("\0");
  const patterns = new Set();
  for (const file of files) {
    if (!/(^|\/)page\.(tsx|ts|jsx|js|mdx)$/.test(file)) continue;
    const parts = file.split("/").slice(1, -1);
    if (parts.some((part) => part.startsWith("@") || part.startsWith("(.") || part.startsWith("_"))) continue;
    patterns.add(`/${parts.filter((part) => !part.startsWith("(")).join("/")}`);
  }
  return patterns;
}

// Only the first match serves the URL. A catch-all can also match a more specific route.
function patternsWithNoRow(patterns, rows) {
  const routes = sortPages([...patterns]).map((pattern) => ({ pattern, re: getRouteRegex(pattern).re }));
  const remaining = new Set(patterns);
  for (const row of rows) {
    if (row.redirectsTo) continue;
    const pathname = decodeURI(new URL(row.settledPath ?? row.path, "https://pubmaxxing.com").pathname);
    const match = routes.find(({ re }) => re.test(pathname));
    if (match) remaining.delete(match.pattern);
  }
  return [...remaining].sort();
}

function routesByPath(budgets) {
  const map = new Map();
  for (const route of budgets.routes ?? []) map.set(route.path, route);
  return map;
}

/** Every raise this route declares, keyed by metric. */
function declaredRaises(route) {
  const map = new Map();
  for (const raise of route.ceilingRaises ?? []) map.set(raise.metric, raise);
  return map;
}

function checkRoute(path, before, after, failures, accepted, firstRecording) {
  const declared = declaredRaises(after);
  for (const metric of METRICS) {
    // A page with no record is held to its ceiling, so a record added later is
    // a raise. Only the change that first records the weights may add them.
    const from =
      metric === "weighedKB" && !firstRecording ? before.weighedKB ?? before.jsDecodedKB : before[metric];
    const to = metric === "weighedKB" && before.weighedKB !== undefined ? after.weighedKB ?? after.jsDecodedKB : after[metric];
    if (typeof from !== "number" || typeof to !== "number") continue;
    if (to <= from) continue;

    const raise = declared.get(metric);
    if (!raise) {
      failures.push(
        `${path} ${metric}: ceiling raised from ${from} to ${to} with no record. ` +
          `A budget raised to make a red build green is not a budget. Make the ` +
          `route lighter. A raise needs the captain's word ` +
          `(docs/PERFORMANCE_BUDGETS.md, "Changing a number").`,
      );
      continue;
    }
    if (raise.from !== from) {
      failures.push(
        `${path} ${metric}: the ceilingRaises record says it came from ${raise.from}, ` +
          `but ${baseRef} has ${from}. A record written from memory is not evidence.`,
      );
    }
    if (raise.to !== to) {
      failures.push(
        `${path} ${metric}: the ceilingRaises record goes to ${raise.to}, ` +
          `but the file says ${to}.`,
      );
    }
    if (typeof raise.measured !== "number" || !Number.isFinite(raise.measured)) {
      failures.push(
        `${path} ${metric}: the ceilingRaises record carries no measured figure. ` +
          `The law asks for a figure measured rather than guessed.`,
      );
    }
    if (typeof raise.why !== "string" || raise.why.trim().length < 20) {
      failures.push(
        `${path} ${metric}: the ceilingRaises record carries no reason worth reading.`,
      );
      continue;
    }
    // A documented raise still gets said out loud. A raise that passes in
    // silence is half the problem this check exists for: the point is that
    // nobody can take a ceiling up without a reader noticing.
    accepted.push(
      `${path} ${metric}: ${from} to ${to}, measured ${raise.measured}. ${raise.why}`,
    );
  }

  // Both the pin timing and the rendered-map checks depend on this address.
  if (before.pinReady?.path && after.pinReady?.path !== before.pinReady.path) {
    failures.push(`${path} pinReady.path: keep the measured route ${before.pinReady.path}.`);
  }
  const beforePin = before.pinReady?.targetMs;
  const afterPin = after.pinReady?.targetMs;
  if (typeof beforePin === "number" && typeof afterPin === "number" && afterPin > beforePin) {
    failures.push(
      `${path} pinReady.targetMs: raised from ${beforePin} to ${afterPin}. ` +
        `The /map pin-ready target comes down at each sweep, never up.`,
    );
  }
}

function main() {
  const base = readBase();
  const head = JSON.parse(readFileSync(BUDGET_FILE, "utf8"));

  const before = routesByPath(base);
  const after = routesByPath(head);
  const failures = [];
  const notes = [];
  const accepted = [];
  // Only the format transition can seed records. The list stays even when it is empty.
  const firstRecording = base.unweighed === undefined && Array.isArray(head.unweighed) &&
    ![...before.values()].some((route) => typeof route.weighedKB === "number");

  if (after.size !== head.routes.length) failures.push("Each budget URL must occur exactly once.");
  for (const [path, route] of after) {
    if (route.pinReady) {
      for (const address of [path, route.pinReady.path]) {
        const sample = after.get(address);
        if (!sample || sample.redirectsTo || (sample.settledPath ?? address) !== address) {
          failures.push(`${address}: keep the rendered map measurement on this URL.`);
        }
      }
    }
    if ((before.get(path)?.pinReady || route.pinReady !== undefined) && !Number.isFinite(route.pinReady?.targetMs)) {
      failures.push(`${path} pinReady.targetMs: expected a finite number.`);
    }
    for (const metric of METRICS) {
      if (metric === "weighedKB" && route[metric] === undefined) continue;
      if (!Number.isFinite(route[metric])) failures.push(`${path} ${metric}: expected a finite number.`);
    }
  }

  for (const [path, beforeRoute] of before) {
    const afterRoute = after.get(path);
    if (!afterRoute) {
      failures.push(
        `${path}: removed from the budget file. An unmeasured route reads as a ` +
          `pass and never fails again, so removing one needs its own argument.`,
      );
      continue;
    }
    if (!beforeRoute.redirectsTo && afterRoute.redirectsTo) {
      accepted.push(`${path}: a redirect replaces a script measurement. Check the destination and the loss of coverage.`);
    }
    if (beforeRoute.readySelector !== afterRoute.readySelector) {
      notes.push(
        `${path}: readySelector changed from "${beforeRoute.readySelector}" to ` +
          `"${afterRoute.readySelector}". That changes where counting stops, so its ` +
          `figures are not comparable to the ones before it.`,
      );
    }
    checkRoute(path, beforeRoute, afterRoute, failures, accepted, firstRecording);
  }

  // A page with no row has no limit, and nothing fails when it grows. The file
  // lists the pages that have none, so the gap is in sight and cannot grow quietly.
  if (base.unweighed !== undefined && !Array.isArray(head.unweighed)) {
    failures.push('Keep "unweighed" as an array, even when no exceptions remain.');
  }
  const unweighed = new Set(head.unweighed ?? []);
  const noRow = patternsWithNoRow(pagePatterns(), after.values());
  for (const pattern of noRow) {
    if (unweighed.has(pattern)) continue;
    failures.push(
      `${pattern}: this page has no row that measures its scripts in ${BUDGET_FILE}, so nothing limits its weight. ` +
        `Add a row for one address of the page: copy the row of a page like it, then write its weight with ` +
        `PAGE_WEIGHT_RECORD=1 npx playwright test e2e/page-weight.spec.ts --project=chromium. ` +
        `To leave a page with no limit needs the captain's word.`,
    );
  }
  for (const pattern of unweighed) {
    if (!noRow.includes(pattern)) failures.push(`${pattern}: listed in "unweighed", but it has a row measuring its scripts or is no longer a page. Take it off the list.`);
  }
  // The change that first writes the list records the gap that was already there.
  const leftOut = base.unweighed ? [...unweighed].filter((pattern) => !base.unweighed.includes(pattern)) : [];
  for (const pattern of leftOut) accepted.push(`${pattern}: a page was left with no weight limit ("unweighed").`);

  const added = [...after.keys()].filter((path) => !before.has(path));
  if (added.length > 0) notes.push(`${added.length} route(s) newly budgeted: ${added.join(", ")}`);

  if (notes.length > 0) {
    console.log(`[budget-ratchet] notes:\n${notes.map((note) => `  - ${note}`).join("\n")}`);
  }

  if (accepted.length > 0) {
    console.log(
      `\n[budget-ratchet] ${accepted.length} budget exception(s) need review. Each exception needs ` +
        `the captain's word:\n` +
        `${accepted.map((entry) => `  - ${entry}`).join("\n")}\n`,
    );
    // The run passes, so the raise is put where a reviewer of the run must see it.
    if (process.env.GITHUB_ACTIONS) {
      for (const entry of accepted) console.log(`::warning title=Budget exceptions::${entry}`);
    }
    if (process.env.GITHUB_STEP_SUMMARY) {
      appendFileSync(
        process.env.GITHUB_STEP_SUMMARY,
        `### Budget exceptions\n\nEach exception needs the captain's word. Check that he gave it.\n\n` +
          `${accepted.map((entry) => `- ${entry}`).join("\n")}\n\n`,
      );
    }
  }

  if (failures.length > 0) {
    console.error(
      `\n[budget-ratchet] a ceiling went the wrong way against ${baseRef}:\n` +
        `${failures.map((failure) => `  - ${failure}`).join("\n")}\n`,
    );
    process.exit(1);
  }
  if (accepted.length === 0) console.log(`[budget-ratchet] no ceiling was raised against ${baseRef}.`);
}

main();
