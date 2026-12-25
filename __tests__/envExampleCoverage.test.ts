import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, it, expect } from "vitest";
import { defined } from "@/__tests__/helpers/defined";

import { PLATFORM_OWNED } from "@/lib/envCoverageLint.mjs";

function documentedNames(): Set<string> {
  const source = readFileSync(join(process.cwd(), ".env.example"), "utf8");
  const names = new Set<string>();
  for (const line of source.split("\n")) {
    const match = /^([A-Z0-9_]+)=/.exec(line.trim());
    if (match) names.add(defined(match[1]));
  }
  return names;
}

describe("environment configuration declarations", () => {
  it("keeps platform-owned names separate from operator settings", () => {
    const documented = documentedNames();
    const overlap = Object.keys(PLATFORM_OWNED).filter((name) => documented.has(name));
    expect(overlap).toEqual([]);
  });

  it("identifies the owner of each platform setting", () => {
    for (const [name, owner] of Object.entries(PLATFORM_OWNED)) {
      expect(name).toMatch(/^[A-Z][A-Z0-9_]*$/);
      expect(owner.trim().length).toBeGreaterThan(0);
    }
  });
});

describe("environment coverage lint rule", () => {
  it("rejects undocumented reads and accepts declared settings", async () => {
    const { Linter } = await import("eslint");
    const { envCoverageRule } = await import("@/lib/envCoverageLint.mjs");
    const linter = new Linter();
    const messages = linter.verify(
      `process.env.DOCUMENTED; process.env.RUNTIME; process.env.MISSING;
       process.env["MISSING_BRACKET"]; process.env[\`MISSING_TEMPLATE\`];
       const { MISSING_DESTRUCTURED } = process.env;
       // process.env.COMMENTED`,
      {
        plugins: { coverage: { rules: { documented: envCoverageRule(["DOCUMENTED"], { RUNTIME: "runtime" }) } } },
        rules: { "coverage/documented": "error" },
      },
    );
    expect(messages.map((message) => message.message)).toEqual([
      "Document MISSING in .env.example or identify its platform owner.",
      "Document MISSING_BRACKET in .env.example or identify its platform owner.",
      "Document MISSING_TEMPLATE in .env.example or identify its platform owner.",
      "Document MISSING_DESTRUCTURED in .env.example or identify its platform owner.",
    ]);
  });
});
