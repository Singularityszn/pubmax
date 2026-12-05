// WHICH SUITES THE COVERAGE RUNNER STARTS (scripts/run-coverage.mjs).
//
// `npm run verify` and the CI unit shards reach the unit suite through
// coverageRuns. It forwards CI excludes to the coverage run alone, drops the
// serial SysV proof when the excludes name it, and leaves the PostgreSQL
// suites to `npm run test:rls` under WITHOUT_POSTGRES, so no suite runs twice
// and none is lost. The no-mistakes test command itself is a config line,
// owned by `.no-mistakes.yaml` and docs/rules/scripts-ci-gates-and-audits.md.

import { describe, expect, it } from "vitest";

import { POSTGRES_BACKED_SUITES, SERIAL_SHM_RUN } from "../scripts/rls/postgresSuites.mjs";
import { WITHOUT_POSTGRES, coverageRuns } from "../scripts/run-coverage.mjs";
import { defined } from "@/__tests__/helpers/defined";

describe("the coverage runner", () => {
  it("gives forwarded CI excludes to the coverage run alone", () => {
    const exclude = ["--exclude", "__tests__/rlsSession.test.ts"];
    const [unit, serial] = coverageRuns(exclude);

    expect(defined(unit).args).toEqual(["run", "--coverage", "--maxWorkers=4", ...exclude]);
    expect(serial).toEqual({
      args: ["run", ...SERIAL_SHM_RUN.suites, "--maxWorkers=1"],
      env: SERIAL_SHM_RUN.env,
    });
  });

  it("drops the serial SysV proof when the forwarded args exclude it", () => {
    const excluded = SERIAL_SHM_RUN.suites.flatMap((suite) => ["--exclude", suite]);

    expect(coverageRuns(excluded)).toHaveLength(1);
  });

  it("leaves every PostgreSQL suite out of a run without PostgreSQL", () => {
    const runs = coverageRuns([WITHOUT_POSTGRES, "--shard=1/2"]);
    expect(runs).toHaveLength(1);
    expect(defined(runs[0]).args).toEqual([
      "run",
      "--coverage",
      "--maxWorkers=4",
      ...POSTGRES_BACKED_SUITES.flatMap((suite) => ["--exclude", suite]),
      "--shard=1/2",
    ]);
  });
});
