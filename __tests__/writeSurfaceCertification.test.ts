import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { DELETE, PATCH, POST, PUT } from "@/app/api/[[...unmatched]]/route";

const CERTIFICATION = readFileSync(
  join(process.cwd(), "docs/WRITE_SURFACE_CERTIFICATION.md"),
  "utf8",
);

describe("mutating API surface certification", () => {
  it("documents account-derived Visit Report and Recommendation identity", () => {
    const visitReports = CERTIFICATION.match(
      /### `app\/api\/visit-reports`[\s\S]*?(?=\n### )/,
    )?.[0] ?? "";
    const recommendations = CERTIFICATION.match(
      /### `app\/api\/weather-recommendations`[\s\S]*?(?=\n### |\s*$)/,
    )?.[0] ?? "";

    expect(visitReports).toMatch(
      /authenticated\s+account's immutable profile id/,
    );
    expect(visitReports).toMatch(
      /visit-report:\$\{contributor\.actor\}:\$\{ipHash\}/,
    );
    expect(visitReports).not.toMatch(/per-handle|self-asserted handle/);
    expect(recommendations).toMatch(
      /authenticated account's\s+immutable profile id/,
    );
    expect(recommendations).toMatch(/profile-based actor/);
    expect(recommendations).not.toMatch(/Keyless development|asserted handle/);
  });

  it.each([
    ["POST", POST],
    ["PUT", PUT],
    ["PATCH", PATCH],
    ["DELETE", DELETE],
  ])("returns a 404 for an unmatched %s request", async (_method, handler) => {
    const response = handler();

    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ code: "NOT_FOUND" });
  });
});
