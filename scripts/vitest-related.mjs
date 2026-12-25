/**
 * `vitest related`, limited to the test files in PUBMAX_TEST_CANDIDATES.
 * The Vitest command line accepts sources or test files, not both.
 */
import { parseCLI, startVitest } from "vitest/node";

const candidates = JSON.parse(process.env.PUBMAX_TEST_CANDIDATES ?? "[]");
// Vitest reads an empty list as "every test".
if (candidates.length === 0) throw new Error("PUBMAX_TEST_CANDIDATES names no test file.");

const { exclude, ...options } = parseCLI(["vitest", ...process.argv.slice(2)]).options;
const vitest = await startVitest("test", candidates, { ...options, cliExclude: exclude, watch: false });
await vitest.exit();
