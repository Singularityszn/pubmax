
import { describe, it, expect } from "vitest";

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
