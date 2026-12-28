// THE TIME ZONE SUITES, WRITTEN DOWN ONCE.
//
// The unit suite runs on worker threads (docs/CI_RUNBOOK.md, "Unit test
// shards"). A thread holds a copy of process.env, and Node reads TZ again
// only when the env of the process changes. So a test that sets TZ on a
// thread keeps the time zone of the host, and it passes without a check of its
// subject. The suites below run one process per file. The lint rule refuses
// the assignment in every other test file.
//
// Plain ESM with a `.d.mts` sidecar: eslint.config.mjs cannot import
// TypeScript, and vitest.config.mts reads the same list.

export const TIMEZONE_SUITES = Object.freeze(["__tests__/icsExport.test.ts", "__tests__/planIntake.test.ts"]);

const SETS_TZ = [
  "AssignmentExpression[left.type='MemberExpression'][left.object.property.name='env']:matches([left.property.name='TZ'], [left.property.value='TZ'])",
  "CallExpression[callee.property.name='stubEnv'][arguments.0.value='TZ']",
].join(", ");

const timezoneRule = {
  meta: {
    type: "problem",
    schema: [],
    messages: {
      thread:
        "A worker thread cannot change the time zone, so this test would pass without a check of its subject. Add the file to TIMEZONE_SUITES in lib/timezoneSuiteFence.mjs.",
    },
  },
  create: (context) => ({ [SETS_TZ]: (node) => context.report({ node, messageId: "thread" }) }),
};

export const TIMEZONE_SUITE_FENCE_CONFIG = [
  {
    files: ["__tests__/**/*.{js,mjs,ts,tsx,mts}"],
    ignores: [...TIMEZONE_SUITES],
    plugins: { "timezone-suite": { rules: { process: timezoneRule } } },
    rules: { "timezone-suite/process": "error" },
  },
];
