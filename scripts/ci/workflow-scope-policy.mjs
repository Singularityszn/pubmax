import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";
import { browserJobCondition } from "./githubExpressions.ts";
import { STOP_QUEUE_RUN } from "./workflow-release-policy.mjs";

const needsOf = (job) => job.needs === undefined ? [] : Array.isArray(job.needs) ? job.needs : [job.needs];
const scopeCondition = (condition, scope, shard = 1, { failed = false, event = "push", split } = {}) => Boolean(runInNewContext(`(${String(condition ?? true).trim().replace(/^\$\{\{([\s\S]*)\}\}$/, "$1").replace(/(needs|steps)\.([\w-]+)/g, '$1["$2"]')})`, {
  steps: { scope: { outputs: { scope, run: scope === "data" ? "true" : "false" } }, plan: { outputs: { split } }, "build-cache": { outputs: {} } },
  needs: { "queue-proof": { result: "success", outputs: {} }, "unit-tests": { result: "success", outputs: {} } },
  matrix: { shard }, github: { event_name: event, ref: "refs/pull/1/merge" },
  success: () => !failed, failure: () => failed, cancelled: () => false, always: () => true,
}, { timeout: 1000 }));

function jobsThatRun(jobs, event, proof, outcomes = {}, outputs = {}) {
  const results = {};
  const pending = Object.keys(jobs);
  while (pending.length > 0) {
    const index = pending.findIndex((id) => needsOf(jobs[id]).every((need) => need in results));
    assert(index >= 0, "a job waits for a job that never reports");
    const [id] = pending.splice(index, 1);
    const job = jobs[id];
    const needs = Object.fromEntries(needsOf(job).map((need) => [need, results[need]]));
    const ancestors = new Set(needsOf(job));
    for (const need of ancestors) for (const upstream of needsOf(jobs[need])) ancestors.add(upstream);
    const allSucceeded = () => [...ancestors].every((need) => results[need].result === "success");
    const expression = String(job.if ?? "true").trim().replace(/^\$\{\{([\s\S]*)\}\}$/, "$1");
    const translated = expression.replaceAll("needs.*.result", "Object.values(needs).map((need) => need.result)")
      .replaceAll("github.event.pull_request.labels.*.name", "pullRequestLabels").replace(/needs\.([\w-]+)/g, 'needs["$1"]');
    const holds = runInNewContext(`(${translated})`, {
      github: { event_name: event, base_ref: "main", repository: "Singularityszn/pubmax", event: { pull_request: { head: { repo: { full_name: "Singularityszn/pubmax" } } } } },
      needs, pullRequestLabels: [], always: () => true, cancelled: () => false,
      success: allSucceeded, failure: () => false, contains: (list, value) => list.includes(value),
    }, { timeout: 1000 });
    const runs = Boolean(holds) && (/\b(always|cancelled|success|failure)\(/.test(expression) || allSucceeded());
    if (!runs) results[id] = { result: "skipped", outputs: {} };
    else if (id === "queue-proof") results[id] = { result: proof.result, outputs: { passed: proof.passed } };
    else results[id] = { result: outcomes[id] ?? "success", outputs: id === "change-scope" ? { scope: "code", layout: "ui" } : outputs[id] ?? {} };
  }
  return Object.keys(results).filter((id) => results[id].result !== "skipped").sort();
}

export function scopePolicy(workflows, check) {
  const all = Object.fromEntries(workflows.map(({ file, parsed }) => [file, parsed]));
  const gated = workflows.flatMap(({ file, parsed }) => Object.entries(parsed?.jobs ?? {})
    .filter(([, job]) => job.steps?.some((entry) => entry.name === "Classify the change"))
    .map(([id, job]) => ({ where: `${file} / ${id}`, job })));
  check(".github/workflows", "heavy jobs use one identical change classifier", () => {
    assert.deepEqual(gated.map(({ where }) => where).sort(), ["ci.yml / coverage", "ci.yml / lint-and-types", "ci.yml / plan-auth", "ci.yml / production-build", "ci.yml / reliability-smoke", "ci.yml / rls-session", "ci.yml / unit-tests", "e2e.yml / change-scope"]);
    const canonical = gated[0].job.steps.find((entry) => entry.name === "Classify the change").run;
    for (const { where, job } of gated) {
      const classify = job.steps.find((entry) => entry.name === "Classify the change");
      assert.equal(classify.id, "scope", where);
      assert.equal(classify.run, canonical, where);
      assert.match(job.steps[0].uses, /^actions\/checkout@/, where);
      assert.equal(job.steps[0].with?.["fetch-depth"], 2, where);
      assert.equal(job.steps.indexOf(classify), 1, where);
    }
  });
  for (const { where, job } of gated) check(where, "pull request step conditions preserve the docs, data and code scopes", () => {
    for (const [scope, heavy, types, named] of [["code", true, true, false], ["data", false, true, true], ["docs", false, false, true]]) {
      for (const shard of [1, 2, 3, 4, 5]) {
        assert.equal(where.startsWith("e2e.yml") ? browserJobCondition(job.if, { labels: ["layout-pins"] }) : scopeCondition(job.if, scope, shard), true);
        const classifier = job.steps.findIndex((entry) => entry.name === "Classify the change");
        for (const [index, entry] of job.steps.entries()) {
          if (["ci.yml / reliability-smoke", "ci.yml / plan-auth"].includes(where) && entry.uses?.startsWith("actions/upload-artifact@")) {
            assert.equal(scopeCondition(entry.if, scope, shard), false);
            assert.equal(scopeCondition(entry.if, scope, shard, { failed: true }), types);
            continue;
          }
          let expected = heavy;
          if (where === "e2e.yml / change-scope" || index <= classifier) expected = true;
          // A required check's summary step reports for every scope.
          else if (entry.name === "Fail when a needed job failed or was cancelled") expected = true;
          // Only a failed job of a merge group stops its run.
          else if (entry.name === STOP_QUEUE_RUN) expected = false;
          // Every scope installs to validate data; lint and both type checks read code and data packs.
          else if (where === "ci.yml / lint-and-types" && entry.name === "Save the ESLint cache") expected = false;
          else if (where === "ci.yml / lint-and-types") expected = ["Restore the ESLint cache", "Lint", "Lint the pages without the cache", "Run the source gates", "Typecheck"].includes(entry.name) ? types : true;
          else if (["ci.yml / reliability-smoke", "ci.yml / plan-auth"].includes(where)) expected = types;
          else if (where === "ci.yml / production-build" && ["Restore job-local caches", "Setup Node", "Fetch the full history for the review scope", "Check changed-file scope", "Wait for the type check and the build"].includes(entry.name)) expected = true;
          else if (where === "ci.yml / production-build" && ["Install dependencies", "Copy the checkout for the type check", "Generate the route types", "Typecheck (TypeScript 6)"].includes(entry.name)) expected = types;
          else if (where === "ci.yml / unit-tests") {
            if (["Setup Node", "Install dependencies"].includes(entry.name)) expected = heavy || shard === 1;
            else if (entry.name === "Build slim venue artifacts") expected = shard === 1;
            else if (entry.name === "Unit tests that name a changed file") expected = named && shard === 1;
          } else if (where === "ci.yml / production-build" && entry.name === "Save the Next.js build cache") expected = false;
          assert.equal(scopeCondition(entry.if, scope, shard), expected, `${entry.name} / ${scope} / ${shard}`);
        }
      }
    }
  });
  check("ci.yml / security", "data validation, review scope and security remain eligible for every scope", () => {
    const ci = all["ci.yml"].jobs;
    const named = (job, names) => job.steps.filter((entry) => names.includes(entry.name));
    for (const scope of ["code", "data", "docs"]) {
      const steps = [
        ...named(ci["lint-and-types"], ["Validate every bundled dataset"]),
        ...named(ci["production-build"], ["Fetch the full history for the review scope", "Check changed-file scope"]),
        ...ci.security.steps,
      ];
      assert.equal(steps.length, 3 + ci.security.steps.length);
      for (const job of [ci["lint-and-types"], ci["production-build"], ci.security]) assert.equal(scopeCondition(job.if, scope), true);
      for (const entry of steps) assert.equal(scopeCondition(entry.if, scope), true, entry.name);
    }
  });
  check("ci.yml", "PRs reserve extra runners only when the related tests need them", () => {
    const { jobs } = all["ci.yml"];
    const focused = ["check", "freshness", "lint-and-types", "related-tests", "rls-session", "security"];
    for (const split of ["true", "false", undefined]) {
      const running = jobsThatRun(jobs, "pull_request", undefined, {}, { freshness: { split } });
      const single = split === "false";
      assert.deepEqual(running, single ? focused.filter((id) => id !== "related-tests") : focused);
      for (const scope of ["code", "data", "docs"]) {
        const steps = jobs.freshness.steps
          .filter((entry) => scopeCondition(entry.if, scope, 1, { event: "pull_request", split }))
          .map((entry) => entry.name);
        assert.deepEqual(steps, [
          "Checkout", "Check whether related tests need extra runners", "Classify the freshness change",
          ...(single ? ["Restore job-local caches"] : []), "Setup Node",
          ...(scope === "data" ? ["Check every tracked feed"] : []),
          "Fetch the full history for the review scope", "Check changed-file scope", "Report test growth",
          ...(single ? ["Install dependencies", "Run related tests"] : []),
        ]);
      }
    }
  });
  // RLS and Security CI report on every push: their last step fails the check
  // when Merge queue proof failed. The freshness gate never runs on a push.
  const mainOnly = { "ci.yml": ["lint-and-types", "production-build", "rls-session", "security"] };
  for (const [file, kept] of Object.entries(mainOnly)) check(file, "main skips only work proved by a green merge queue run", () => {
    const jobs = all[file].jobs;
    assert.deepEqual(jobsThatRun(jobs, "push", { result: "success", passed: "true" }), ["check", "queue-proof", ...kept].sort());
    const proved = Object.keys(jobs).filter((id) => needsOf(jobs[id]).includes("queue-proof"));
    assert(proved.length > 0);
    for (const [event, proof] of [["push", { result: "success", passed: "false" }], ["push", { result: "failure" }], ["merge_group", { result: "success" }], ["workflow_dispatch", { result: "success" }]]) {
      const running = jobsThatRun(jobs, event, proof);
      for (const id of proved) assert(running.includes(id), `${event} / ${id}`);
      assert.equal(running.includes("queue-proof"), event === "push");
    }
    // The unit shards run every file that the related tests of a pull request pick from.
    const notInQueue = ["queue-proof", "related-tests"];
    assert.deepEqual(jobsThatRun(jobs, "merge_group", { result: "skipped" }), Object.keys(jobs).filter((id) => !notInQueue.includes(id)).sort());
    const guard = jobs.check.steps.find((entry) => entry.name === "Reject skipped merge checks");
    assert.equal(/del\(([^)]*)\)/.exec(guard.run)?.[1], notInQueue.map((id) => `."${id}"`).join(", "));
    assert(guard && browserJobCondition(guard.if, { event: "merge_group" }), "the queue must reject skipped checks");
  });
}
