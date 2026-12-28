// Shared settings for the history properties.
//
// Each file in this folder states one invariant for one class of bug that the
// fix history shows, and applies it to several modules. tools/prefix.mjs replays
// each property against the code as it was before the fixes of that class.
import * as fc from "fast-check";

/** A fixed seed keeps a run repeatable. Set HISTORY_SEED to explore. */
const SEED = Number(process.env.HISTORY_SEED ?? 20261228);
const RUNS = Number(process.env.HISTORY_RUNS ?? 2000);

console.info(`[history properties] fast-check seed ${SEED}, ${RUNS} runs per property`);

// fast-check 5 reports a failure through a promise, for a synchronous property
// too. A caller that does not await this sees its test pass.
export async function check<Ts>(property: fc.Property<Ts>, runs = RUNS): Promise<void> {
  await fc.assert(property, {
    seed: SEED,
    numRuns: runs,
    noDefaultPlugins: true,
    plugins: [fc.defaultReporter({ includeErrorInReport: true })],
  });
}
