import { describe, expect, it } from "vitest";

// The audit gate may waive named advisories (see WAIVED_ADVISORIES in the
// script). These tests pin the blast radius of that mechanism: a waiver
// covers exactly the advisory named, and a finding that mixes a waived
// advisory with anything else still fails. Generic classification uses a local
// map. CLI cases exercise the current configuration.

// @ts-expect-error - plain .mjs build script, no type declarations
import { auditFailureExitCode, classifyFindings } from "../scripts/resilient-audit.mjs";

const WAIVED_URL = "https://github.com/advisories/GHSA-xxxx-waived-zzzz";
const OTHER_URL = "https://github.com/advisories/GHSA-xxxx-yyyy-zzzz";

const EXAMPLE_WAIVERS = new Map([[WAIVED_URL, "high"]]);

function advisory(url: string, severity = "high") {
  return { source: 1, name: "pkg", dependency: "pkg", title: "t", url, severity };
}

// The chain that npm reports for plist, with any further advisories on plist.

describe("resilient-audit waivers", () => {
  it("fails a finding that mixes a waived advisory with an unwaived one", () => {
    const report = {
      vulnerabilities: {
        "brace-expansion": { name: "brace-expansion", severity: "high", via: [advisory(WAIVED_URL)] },
        mixed: { name: "mixed", severity: "high", via: ["brace-expansion", advisory(OTHER_URL)] },
      },
    };
    expect(classifyFindings(report, EXAMPLE_WAIVERS).unwaived).toEqual(["mixed"]);
  });
});
