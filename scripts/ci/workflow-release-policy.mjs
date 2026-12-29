import assert from "node:assert/strict";
import { PERF_AB_JOB_WALL_MS } from "../../lib/performanceAbEvidence.ts";
import { browserJobCondition, browserJobName } from "./githubExpressions.ts";

// The summary job of each pull request workflow. It needs every pull request
// job of its workflow. CI check is the one aggregate the merge needs.
export const AGGREGATE_CHECKS = { "ci.yml": "CI check", "e2e.yml": "Browser tests check" };
// The check names the main ruleset requires, by "file / job". The last three
// are jobs CI check also needs; they keep their old names only until the
// ruleset requires CI check alone (docs/CI_RUNBOOK.md).
const REQUIRED_CHECKS = {
  "ci.yml / check": "CI check", "ci.yml / rls-session": "RLS session check",
  "ci.yml / security": "Security CI check", "ci.yml / freshness": "Freshness check",
};
// The step that cancels a merge queue run when its job fails (docs/CI_RUNBOOK.md,
// "A failed merge queue job cancels its run").
export const STOP_QUEUE_RUN = "Stop the merge queue run after a failure";
const SUMMARY = "Fail when a needed job failed or was cancelled";
const needsOf = (job) => job.needs === undefined ? [] : Array.isArray(job.needs) ? job.needs : [job.needs];
const step = (job, name) => {
  const found = job.steps?.find((entry) => entry.name === name);
  assert(found, `missing step ${name}`);
  return found;
};

export function releasePolicy(workflows, check) {
  const all = Object.fromEntries(workflows.map(({ file, parsed }) => [file, parsed]));
  const ci = all["ci.yml"]?.jobs;
  if (ci) {
    check("ci.yml", "release build and independent checks", () => {
      const build = ci["production-build"];
      assert.equal(browserJobName(build.name, { event: "merge_group" }), "Production build");
      assert.equal(step(build, "Build").run.trim(), "npm run build");
      // The build starts beside lint and still runs on a proved main push, to save the build cache.
      assert.deepEqual(needsOf(build), ["queue-proof"]);
      assert.equal(build.if, "${{ !cancelled() && github.event_name != 'schedule' && github.event_name != 'pull_request' }}");
      for (const id of ["lint-and-types", "unit-tests"]) assert.deepEqual(needsOf(ci[id]), ["queue-proof"]);
      assert.equal(ci["unit-tests"].strategy?.["max-parallel"], undefined);
      assert(build.steps.indexOf(step(build, "Generate the route types")) < build.steps.indexOf(step(build, "Typecheck (TypeScript 6)")));
      assert.equal(step(build, "Generate the route types").run.trim(), "npx next typegen");
      assert.equal(step(build, "Typecheck (TypeScript 6)").run.trim(), "node node_modules/typescript/bin/tsc --noEmit");
      for (const name of ["Generate the route types", "Typecheck (TypeScript 6)"]) {
        assert.equal(step(build, name).if, "steps.scope.outputs.scope != 'docs' && needs.queue-proof.outputs.passed != 'true' && github.event_name != 'pull_request'");
      }
      assert(!ci["lint-and-types"].steps.some((entry) => entry.name === "Typecheck (TypeScript 6)"));
    });
    check("ci.yml / production-build", "the TypeScript 6 check runs beside the build in its own copy, and a failure of either fails the job", () => {
      const job = ci["production-build"];
      const [copy, typegen, typecheck, build] = ["Copy the checkout for the type check", "Generate the route types", "Typecheck (TypeScript 6)", "Build"].map((name) => step(job, name));
      const wait = job.steps.findIndex((entry) => "wait-all" in entry);
      // The build rewrites .next/types and data packs that the type check reads, so the type check reads a copy.
      assert.deepEqual(copy.run.trim().split("\n"), ["git worktree add --detach ../typecheck HEAD", 'ln -s "$GITHUB_WORKSPACE/node_modules" ../typecheck/node_modules']);
      assert.equal(copy.if, typecheck.if);
      assert.deepEqual(job.steps.slice(job.steps.indexOf(copy), wait), [copy, typegen, typecheck, build]);
      for (const entry of [copy, build]) assert.equal(entry["working-directory"], undefined, entry.name);
      for (const entry of [typegen, typecheck]) assert.equal(entry["working-directory"], "../typecheck", entry.name);
      for (const entry of job.steps.slice(0, wait)) assert.equal(entry.background, [typecheck, build].includes(entry) ? true : undefined, entry.name);
      // The job stays red when a background step fails: nothing may continue past the wait.
      assert.deepEqual(Object.keys(job.steps[wait]).sort(), ["name", "wait-all"]);
      for (const entry of [typecheck, build]) assert.equal(entry["continue-on-error"], undefined, entry.name);
    });
    check("ci.yml / lint-and-types", "the checks run side by side, one failure hides no other, and a proved main push keeps the cached lint", () => {
      const job = ci["lint-and-types"];
      const first = job.steps.indexOf(step(job, "Lint"));
      const wait = job.steps.findIndex((entry) => "wait-all" in entry);
      assert.deepEqual(job.steps.slice(first, wait).map((entry) => entry.name), ["Lint", "Lint the pages without the cache", "Run the source gates", "Typecheck", "Validate every bundled dataset"]);
      // The job stays red when a background step fails: nothing may continue past the wait.
      assert.deepEqual(Object.keys(job.steps[wait]).sort(), ["name", "wait-all"]);
      for (const entry of job.steps.slice(first, wait)) {
        assert.equal(entry.background, true, entry.name);
        assert.equal(entry["continue-on-error"], undefined, entry.name);
        assert.equal(/needs\.queue-proof\.outputs\.passed != 'true'/.test(entry.if), entry.name !== "Lint", entry.name);
      }
      assert.equal(job.if, "${{ !cancelled() && github.event_name != 'schedule' }}");
      assert.deepEqual(step(job, "Typecheck").run.trim().split("\n"), ["npm run typecheck", "npm run typecheck:e2e"]);
      const data = step(job, "Validate every bundled dataset");
      assert.equal(data.env?.PUBMAX_VERIFY_COMMITTED_DATA, "1");
      assert.deepEqual(data.run.trim().split("\n"), ["npm run build:venue-details", "npm run validate-data"]);
    });
    check("ci.yml / lint-and-types", "restore the ESLint cache everywhere, save it only on main, and lint cross-file fences uncached", () => {
      const job = ci["lint-and-types"];
      const restore = step(job, "Restore the ESLint cache");
      const save = step(job, "Save the ESLint cache");
      const lint = step(job, "Lint");
      assert(job.steps.indexOf(step(job, "Install dependencies")) < job.steps.indexOf(restore));
      assert(job.steps.indexOf(restore) < job.steps.indexOf(lint));
      assert(job.steps.indexOf(save) > job.steps.findIndex((entry) => "wait-all" in entry));
      assert.match(restore.uses, /^actions\/cache\/restore@[0-9a-f]{40}$/);
      assert.match(save.uses, /^actions\/cache\/save@[0-9a-f]{40}$/);
      for (const entry of [restore, save]) assert.equal(entry.with?.path, "node_modules/.cache/eslint");
      assert.equal(save.with?.key, restore.with?.key);
      for (const input of ["package-lock.json", "eslint.config.mjs", "lib/**/*.mjs", ".env.example"]) assert(String(restore.with?.key).includes(`'${input}'`), input);
      assert(String(restore.with?.["restore-keys"]).trim().length > 0);
      assert(String(restore.with?.key).startsWith(String(restore.with?.["restore-keys"]).trim()));
      assert.equal(save.if, "steps.scope.outputs.scope != 'docs' && github.event_name == 'push' && github.ref == 'refs/heads/main'");
      assert.match(lint.run, /^npx eslint \. --cache --cache-strategy content --cache-location node_modules\/\.cache\/eslint\/(?: --concurrency \d)?$/);
      assert.equal(step(job, "Lint the pages without the cache").run, "git ls-files -z -- 'app/*.ts' 'app/*.tsx' ':!app/api/' | xargs -0 npx eslint --no-cache");
      assert.deepEqual(step(job, "Run the source gates").run.trim().split("\n"), ["set -euo pipefail", ...["lint:workflows", "deadcode", "gate:e2e-waits", "gate:e2e-skips", "gate:css-hygiene", "gate:unique-migrations", "gate:budget-ratchet"].map((name) => `npm run ${name}`)]);
    });
    check("ci.yml / production-build", "restore the build cache, save only the first main build each day and build nothing once it is saved", () => {
      const job = ci["production-build"];
      const restore = step(job, "Restore the Next.js build cache");
      const save = step(job, "Save the Next.js build cache");
      assert(job.steps.indexOf(restore) < job.steps.indexOf(step(job, "Install dependencies")));
      // Only a build that ended is saved.
      assert(job.steps.indexOf(save) > job.steps.findIndex((entry) => "wait-all" in entry));
      // A proved main push installs and builds only while today's cache is missing. Nothing else may skip the build.
      const cacheMissing = "(needs.queue-proof.outputs.passed != 'true' || steps.build-cache.outputs.cache-hit != 'true')";
      assert.equal(restore.id, "build-cache");
      assert.equal(restore.with?.["lookup-only"], "${{ needs.queue-proof.outputs.passed == 'true' }}");
      assert.equal(step(job, "Install dependencies").if, `steps.scope.outputs.scope != 'docs' && ${cacheMissing}`);
      assert.equal(step(job, "Build").if, `steps.scope.outputs.scope == 'code' && github.event_name != 'pull_request' && ${cacheMissing}`);
      assert(job.steps.indexOf(step(job, "Name the build cache for today")) < job.steps.indexOf(restore));
      assert.match(restore.uses, /^actions\/cache\/restore@[0-9a-f]{40}$/);
      assert.match(save.uses, /^actions\/cache\/save@[0-9a-f]{40}$/);
      for (const entry of [restore, save]) assert.equal(entry.with?.path, ".next/cache");
      assert.equal(save.with?.key, restore.with?.key);
      assert(String(restore.with?.key).includes("hashFiles('package-lock.json')"));
      assert.match(String(restore.with?.key), /\$\{\{ steps\.cache-day\.outputs\.day \}\}$/);
      assert(!String(restore.with?.key).includes("github.sha"));
      assert(String(restore.with?.["restore-keys"]).includes("hashFiles('package-lock.json')"));
      assert.equal(restore.if, "steps.scope.outputs.scope == 'code' && github.event_name != 'pull_request'");
      assert.equal(save.if, "steps.scope.outputs.scope == 'code' && github.event_name == 'push' && github.ref == 'refs/heads/main' && steps.build-cache.outputs.cache-hit != 'true'");
    });
    check("ci.yml / coverage", "merge coverage from every unit shard without weakening the final thresholds", () => {
      const job = ci["unit-tests"];
      const run = step(job, "Unit tests with coverage");
      assert.equal(all["ci.yml"].on.pull_request, null);
      assert(!run.run.split(/\s+/).some((word) => word === "related" || word.startsWith("--changed")));
      assert.deepEqual(job.strategy?.matrix?.shard, [1, 2, 3, 4]);
      for (const shard of job.strategy.matrix.shard) {
        const words = run.run.replaceAll("${{ matrix.shard }}", String(shard)).trim().split(/\s+/);
        assert.deepEqual(words.slice(0, 4), ["npm", "run", "coverage", "--"]);
        for (const word of [`--shard=${shard}/${job.strategy.matrix.shard.length}`, "--coverage.thresholds.statements=0", "--coverage.thresholds.branches=0", "--coverage.thresholds.functions=0", "--coverage.thresholds.lines=0", "--reporter=blob", `--outputFile.blob=blob-reports/blob-${shard}.json`]) assert(words.includes(word));
        assert.equal(run.env?.PUBMAX_RLS_NO_PG, "1");
      }
      // Coverage merges the blobs and enforces the thresholds once every shard passed.
      const summary = ci.coverage;
      assert.deepEqual(needsOf(summary), ["unit-tests"]);
      assert.equal(summary.if, "${{ !cancelled() && needs.unit-tests.result == 'success' }}");
      assert.equal(step(summary, "Download coverage blobs").with?.path, "blob-reports");
      assert.deepEqual(step(summary, "Enforce coverage").run.trim().split(/\s+/), ["npx", "vitest", "--merge-reports=blob-reports", "--coverage"]);
      for (const name of ["Download coverage blobs", "Enforce coverage"]) {
        assert.equal(step(summary, name).if, "steps.scope.outputs.scope == 'code'");
      }
      assert(!summary.steps.some((entry) => /--coverage\.thresholds/.test(entry.run ?? "")));
    });
  }
  const heapSteps = ["ci.yml", "performance.yml"].flatMap((file) => Object.entries(all[file]?.jobs ?? {}).flatMap(([job, value]) =>
    (value.steps ?? []).map((entry) => ({ file, job, ...entry }))));
  check("ci.yml / performance.yml", "build and typecheck heap", () => {
    const needsHeap = heapSteps.filter((entry) => /npm run build(?!:)|next build|npm run typecheck|node_modules\/typescript\/bin\/tsc|playwright test|scripts\/perf-ab\.mjs|scripts\/e2e\/run-disposable-plan-auth\.mjs --perf-(?:budget|ux)\b/.test(entry.run ?? ""));
    assert(needsHeap.length > 0);
    for (const entry of needsHeap) assert(Number(/--max-old-space-size=(\d+)/.exec(String(entry.env?.NODE_OPTIONS ?? ""))?.[1] ?? 0) >= 6144, `${entry.file} / ${entry.job} / ${entry.name}`);
    for (const name of ["Typecheck", "Typecheck (TypeScript 6)"]) assert(needsHeap.some((entry) => entry.name === name));
    const wall = all["performance.yml"].jobs["performance-budget"]["timeout-minutes"];
    assert.equal(wall * 60_000, PERF_AB_JOB_WALL_MS);
    const sweep = needsHeap.filter((entry) => entry.file === "performance.yml" && entry.job === "performance-budget"
      && entry.run?.trim() === "node scripts/e2e/run-disposable-plan-auth.mjs --perf-budget");
    assert.equal(sweep.length, 1);
    assert.equal(sweep[0].env?.PUBMAX_PERF_AB_JOB_WALL_MS, String(wall * 60_000));
  });
  const jobAt = (where) => {
    const [file, id] = where.split(" / ");
    return all[file]?.jobs?.[id];
  };
  const summarized = [...Object.keys(AGGREGATE_CHECKS).map((file) => `${file} / check`), ...Object.keys(REQUIRED_CHECKS)];
  const summarySteps = [...new Set(summarized)].flatMap((where) => {
    const job = jobAt(where);
    if (!job?.steps?.length || needsOf(job).length === 0) return [];
    const last = { ...job.steps.at(-1) };
    delete last.if;
    return [last];
  });
  const names = Object.keys(AGGREGATE_CHECKS).flatMap((file) => Object.values(all[file]?.jobs ?? {}).map((job) => browserJobName(job.name)));
  // A job that does work and then reports for others ends with the same
  // summary step as every summary, and that step runs even after a failed step.
  const endsWithSummary = (job) => {
    if (needsOf(job).length === 0 || job.steps.length === 0) return;
    const { if: condition, ...last } = job.steps.at(-1);
    if (job.steps.length > 1) assert.equal(condition, "${{ always() }}");
    else assert.equal(condition, undefined);
    for (const other of summarySteps) assert.deepEqual(last, other);
  };
  for (const [file, name] of Object.entries(AGGREGATE_CHECKS)) {
    check(file, "aggregate summary reports every dependency on an active run", () => {
      const { jobs } = all[file];
      const summary = jobs.check;
      assert.equal(browserJobName(summary.name), name);
      assert.equal(names.filter((entry) => entry === name).length, 1);
      const omitted = file === "e2e.yml" ? ["full-suite", "full-suite-gl", "nightly-failure-issue"] : [];
      const needs = needsOf(summary);
      assert.deepEqual([...needs].sort(), Object.keys(jobs).filter((id) => id !== "check" && !omitted.includes(id)).sort());
      // The browser summary is not required, so it starts only where the layout pins can run.
      const labels = file === "e2e.yml" ? ["layout-pins"] : [];
      for (const dependency of needs) {
        for (const upstream of needsOf(jobs[dependency])) assert(needs.includes(upstream));
        for (const result of ["success", "failure", "cancelled", "skipped"]) {
          const results = needs.map((id) => id === dependency ? result : "success");
          for (const event of file === "e2e.yml" ? ["pull_request", "workflow_dispatch", "schedule"] : ["pull_request"]) {
            assert.equal(browserJobCondition(summary.if, { event, labels, results }), true, `${event} / ${result}`);
            if (file === "e2e.yml" && result === "cancelled") {
              assert.equal(browserJobCondition(summary.if, { event, labels, results, cancelled: true }), true);
            }
          }
        }
      }
      if (file === "e2e.yml") {
        for (const event of ["pull_request", "push", "merge_group"]) assert.equal(browserJobCondition(summary.if, { event }), false, event);
      }
      // A summary only reads results: it installs nothing and stops after 5 minutes.
      assert(summary.steps.every((entry) => entry.uses === undefined));
      assert.equal(summary["timeout-minutes"], 5);
      endsWithSummary(summary);
    });
  }
  for (const [where, name] of Object.entries(REQUIRED_CHECKS)) {
    check(where, "required check keeps its name and reports for pull requests and merge groups", () => {
      const job = jobAt(where);
      assert(job, `missing ${where}`);
      assert.equal(browserJobName(job.name), name);
      assert.equal(names.filter((entry) => entry === name).length, 1);
      for (const event of ["pull_request", "merge_group"]) {
        // A job that needs nothing only waits for its own event.
        for (const result of needsOf(job).length === 0 ? ["success"] : ["success", "failure", "cancelled", "skipped"]) {
          const context = { event, results: needsOf(job).map(() => result) };
          assert.equal(browserJobCondition(job.if, context), true, `${event} / ${result}`);
          if (needsOf(job).length) {
            assert.equal(browserJobCondition(job.if, { ...context, cancelled: true }), event !== "pull_request",
              `${name} should release a cancelled PR but report a cancelled merge group`);
          }
        }
      }
      endsWithSummary(job);
    });
  }
  check("ci.yml", "a failed merge queue job stops its run and no other event does", () => {
    // queue-proof and related-tests never run in the queue, and check only reads results.
    // security hands its token to zizmor, so that token stays read-only.
    const queued = Object.keys(ci).filter((id) => !["check", "queue-proof", "related-tests", "security"].includes(id));
    assert.equal(ci.security.permissions, undefined);
    assert.deepEqual(Object.keys(ci).filter((id) => ci[id].steps.some((entry) => entry.name === STOP_QUEUE_RUN)), queued);
    for (const id of queued) {
      const job = ci[id];
      const stop = step(job, STOP_QUEUE_RUN);
      assert.deepEqual(job.permissions, { contents: "read", actions: "write" }, id);
      // One step, the same in every job. A refused cancel only warns: the job has
      // failed already and the run finishes as before.
      assert.deepEqual(stop, {
        name: STOP_QUEUE_RUN,
        if: "${{ failure() && github.event_name == 'merge_group' }}",
        "timeout-minutes": 2,
        env: { GH_TOKEN: "${{ github.token }}" },
        run: [
          'echo "::error title=Failed and cancelled the merge queue run::The job $GITHUB_JOB failed. Read its red step. GitHub shows this job as cancelled."',
          'gh api -X POST "repos/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID/cancel" --silent ||',
          '  echo "::warning::GitHub refused the cancel. Every job will finish."', "",
        ].join("\n"),
      }, id);
      // Failure evidence uploads first. Only the summary of a required check may follow.
      const later = job.steps.slice(job.steps.indexOf(stop) + 1).map((entry) => entry.name);
      assert.deepEqual(later, job.steps.some((entry) => entry.name === SUMMARY) ? [SUMMARY] : [], id);
    }
  });
  check("ci.yml", "only PRs behind a protected main can defer checks and only pushes can reuse a green run", () => {
    const proof = all["ci.yml"].jobs["queue-proof"];
    assert.equal(proof.if, "github.event_name == 'push'");
    assert.deepEqual(proof.permissions, { actions: "read" });
    assert.deepEqual(proof.outputs, { passed: "${{ steps.proof.outputs.passed }}" });
    assert.equal(step(ci.check, "Confirm main requires the merge queue").if, "${{ !cancelled() && github.event_name == 'pull_request' }}");
    // Every share of the related tests has one runner, and each runner reads the same split.
    const related = ci["related-tests"];
    assert.equal(step(ci.freshness, "Run related tests").run, "node scripts/verify-changed.mjs --pr-tests 1/1");
    assert.equal(step(ci.freshness, "Install dependencies")["timeout-minutes"], 3);
    assert.equal(step(ci.freshness, "Run related tests")["timeout-minutes"], 5);
    assert.deepEqual(related.strategy?.matrix?.shard, [1, 2, 3]);
    assert.deepEqual(needsOf(related), ["freshness"]);
    const plan = step(ci.freshness, "Check whether related tests need extra runners");
    assert.equal(plan.id, "plan");
    assert.equal(plan.if, "github.event_name == 'pull_request'");
    assert.equal(plan.run, 'node scripts/verify-changed.mjs --pr-tests-split >> "$GITHUB_OUTPUT"');
    assert.equal(ci.freshness.outputs.split, "${{ steps.plan.outputs.split }}");
    assert.equal(related.if, "github.event_name == 'pull_request' && needs.freshness.outputs.split != 'false'");
    assert.equal(step(related, "Run related tests").run, "node scripts/verify-changed.mjs --pr-tests ${{ matrix.shard }}/3");
    assert.deepEqual(step(related, "Run related tests").env, step(ci.freshness, "Run related tests").env);
    for (const job of [related, ci.freshness]) {
      assert.equal(step(job, "Run related tests")["continue-on-error"], undefined);
      assert.equal(step(job, "Install dependencies").run.trim(), "npm ci\nnpm run deps:install-scripts");
    }
    for (const entry of related.steps) assert.equal(entry.if, undefined, entry.name);
    assert.equal(step(ci["rls-session"], "Run effective RLS session tests").run,
      "npm run test:rls ${{ github.event_name == 'pull_request' && '-- --focused' || '' }}");
  });
}
