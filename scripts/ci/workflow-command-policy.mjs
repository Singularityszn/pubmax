import assert from "node:assert/strict";

function downloadPolicy(workflows, check) {
  for (const id of ["security", "rls-session"]) check(`ci.yml / ${id}`, "active pinned installers use verified sources and content-addressed caches", () => {
    const jobs = [workflows.find((entry) => entry.file === "ci.yml").parsed.jobs[id]];
    const installers = Object.values(jobs).flatMap((job) => (job.steps ?? []).flatMap((step, index) => {
      const lines = (step.run ?? "").replace(/\\\n/g, " ").split("\n").map((line) => line.trim());
      return lines.some((line) => line.split(/\s+/)[0] === "scripts/ci/install-pinned-tool.sh") ? [{ step, before: job.steps[index - 1] }] : [];
    }));
    assert(installers.length > 0);
    if (id === "rls-session") assert(Object.values(jobs).some((job) => job.steps?.some((step) => /\b(curl|apt-get)\b/.test(step.run ?? ""))));
    for (const { step, before } of installers) {
      const env = step.env;
      assert.match(before.uses, /^actions\/cache@[0-9a-f]{40}$/);
      assert.equal(before.with?.path, `~/.cache/pubmax-tools/${env.TOOL_NAME}-${env.TOOL_VERSION}-${env.TOOL_SHA256}`);
      assert(before.with?.key.includes(env.TOOL_VERSION));
      assert(before.with?.key.includes(env.TOOL_SHA256));
      assert.match(env.TOOL_SHA256, /^[0-9a-f]{64}$/);
      assert.match(env.TOOL_URL, /^https:\/\/github\.com\/.+\/releases\/download\//);
      assert(env.TOOL_URL.includes(env.TOOL_VERSION));
      if (env.TOOL_FALLBACK === "pip") assert.match(env.TOOL_PIP_REQUIREMENT, new RegExp(`==${env.TOOL_VERSION} --hash=sha256:[0-9a-f]{64}$`));
      else if (env.TOOL_FALLBACK === "docker") {
        assert.equal(env.TOOL_IMAGE, "postgrest/postgrest@sha256:bea1c76a856fa39d1e542d25911cf95d02fe2bf971992d033044ff209f1504b8");
        assert.equal(env.TOOL_IMAGE_PATH, "/bin/postgrest");
        assert.equal(env.TOOL_BINARY_SHA256, "9d363ab48d45a2d02d8ab82f8e9c6b541eca87c86be76bad5a3ff090ae03f3cc");
      } else {
        assert.equal(env.TOOL_FALLBACK, "go");
        assert.match(env.TOOL_GO_MODULE, new RegExp(`@v${env.TOOL_VERSION}$`));
      }
    }
  });
}

export function commandPolicy(workflows, check) {
  downloadPolicy(workflows, check);
  const all = Object.fromEntries(workflows.map(({ file, parsed }) => [file, parsed]));
  check("ci.yml / freshness", "freshness detects data changes and fails closed", () => {
    const detection = all["ci.yml"].jobs.freshness;
    const classify = detection.steps.find((entry) => entry.id === "scope");
    const fetch = detection.steps.find((entry) => entry.name === "Fetch the queue range");
    assert(all["ci.yml"].on.schedule.some((entry) => entry.cron === "47 7 * * *"));
    // A failed classifier fails the check: it never reads as "no data changed".
    assert.equal(classify.if, undefined);
    assert.equal(classify["continue-on-error"], undefined);
    assert.equal(detection.steps[0].with?.["fetch-depth"], 2);
    const range = { BASE_SHA: "${{ github.event.merge_group.base_sha }}", HEAD_SHA: "${{ github.event.merge_group.head_sha }}" };
    assert.deepEqual(classify.env, { EVENT_NAME: "${{ github.event_name }}", ...range });
    assert.equal(fetch.if, "github.event_name == 'merge_group'");
    assert.deepEqual(fetch.env, { ...range, GH_TOKEN: "${{ github.token }}" });
    assert.equal(detection.needs, undefined);
    const named = (name) => detection.steps.find((entry) => entry.name === name);
    assert.equal(named("Check every tracked feed").if, "steps.scope.outputs.run == 'true'");
    assert.equal(named("Setup Node").if, "steps.scope.outputs.run == 'true' || github.event_name == 'pull_request'");
    for (const name of ["Restore job-local caches", "Install dependencies", "Run related tests"]) {
      assert.equal(named(name).if, "github.event_name == 'pull_request' && steps.plan.outputs.split == 'false'");
    }
    assert.deepEqual(detection.steps.filter((entry) => entry.uses).map((entry) => entry.uses.split("@")[0]),
      ["actions/checkout", "./.github/actions/pubmax-job-local-caches", "actions/setup-node"]);
  });
  check("ci.yml / freshness", "each merge group cancels the runs of replaced groups and cannot fail on it", () => {
    const job = all["ci.yml"].jobs.freshness;
    const cancel = job.steps.find((entry) => entry.name === "Cancel the runs of replaced merge groups");
    // The script arrives with the checkout, and the job waits for no other job.
    assert.equal(job.steps.indexOf(cancel), 1);
    assert.equal(job.needs, undefined);
    assert.deepEqual(job.permissions, { contents: "read", actions: "write" });
    assert.equal(cancel.if, "github.event_name == 'merge_group'");
    // The required check never fails because the cancel failed or hung.
    assert.equal(cancel["continue-on-error"], true);
    assert.equal(cancel["timeout-minutes"], 3);
    assert.deepEqual(cancel.env, { GH_TOKEN: "${{ github.token }}" });
    assert.equal(cancel.run, "scripts/ci/cancel-replaced-queue-runs.sh");
  });
  check("ci.yml / security", "gitleaks receives the event and the exact range of each event", () => {
    const step = all["ci.yml"].jobs.security.steps.find((entry) => entry.name === "gitleaks");
    assert.deepEqual(step.env, {
      EVENT_NAME: "${{ github.event_name }}",
      BASE_SHA: "${{ github.event.pull_request.base.sha || github.event.merge_group.base_sha || github.event.before }}",
      HEAD_SHA: "${{ github.event.pull_request.head.sha || github.event.merge_group.head_sha || github.sha }}",
      GH_TOKEN: "${{ github.token }}",
    });
  });
  check("weather-refresh.yml", "weather refresh runs with temporary credentials and no branch condition", () => {
    const steps = all["weather-refresh.yml"].jobs.refresh.steps.filter((entry) => ["Configure review commit identity", "Refresh cache and open review PR"].includes(entry.name));
    assert.deepEqual(steps.map((entry) => entry.name), ["Configure review commit identity", "Refresh cache and open review PR"]);
    assert.equal(steps[1].env?.GH_TOKEN, "${{ secrets.GITHUB_TOKEN }}");
    for (const entry of steps) {
      assert.equal(entry.if, undefined);
      assert.equal(typeof entry.run, "string");
    }
  });
  check("prod-smoke.yml", "dispatched smoke binds the expected deployment and source commit", () => {
    const workflow = all["prod-smoke.yml"];
    const input = workflow.on.workflow_dispatch.inputs.deployment_id;
    assert.equal(input.required, false);
    assert.equal(input.type, "string");
    assert.equal(workflow["run-name"], "Production smoke ${{ inputs.deployment_id || github.run_id }}");
    const step = Object.values(workflow.jobs).flatMap((job) => job.steps).find((entry) => entry.env?.EXPECTED_DEPLOYMENT_ID);
    assert.equal(step.env.EXPECTED_DEPLOYMENT_ID, "${{ inputs.deployment_id }}");
    assert.equal(step.env.EVENT_NAME, "${{ github.event_name }}");
    assert.equal(step.env.EXPECTED_SHA, "${{ github.event.deployment.sha }}");
  });
  for (const [file, id] of [["e2e.yml"], ["ci.yml", "law-pins"]]) check(id ? `${file} / ${id}` : file, "the Playwright report gate runs where the report is produced", () => {
    const jobs = id ? [all[file].jobs[id]] : Object.values(all[file].jobs);
    const steps = jobs.flatMap((job) => job.steps);
    assert(steps.some((entry) => Object.hasOwn(entry.env ?? {}, "PLAYWRIGHT_JSON_OUTPUT_NAME")));
    assert(steps.some((entry) => (entry.run ?? "").includes("scripts/assert-playwright-gate.mjs")));
  });
}
