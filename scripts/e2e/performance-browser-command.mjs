export function performanceBrowserArgs(mode) {
  const specs = {
    "--perf-budget": "e2e/performance-budget.spec.ts",
    "--perf-ux": "e2e/ux-lane-perf-verification.spec.ts",
    "--perf-gate-z": "e2e/gate-z-performance.spec.ts",
  };
  const spec = specs[mode];
  if (!spec) throw new Error(`Unknown performance browser mode: ${mode}`);
  return ["test", spec, "--grep", ".*", "--project=chromium", "--workers=1", "--trace=off"];
}
