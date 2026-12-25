import { describe, expect, it } from "vitest";

import { parsePlanGenerationRequest } from "@/lib/planGenerationRequest";

const NOW = new Date("2026-07-20T12:00:00.000Z");

function request(body: unknown): Request {
  return new Request("http://test", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

describe("parsePlanGenerationRequest", () => {
  it.each([
    ["a string", "clapham"],
    ["an array", []],
    ["an unknown key", { unknown: true }],
    ["an invalid known value", { groupSize: 0 }],
    ["a non-boolean wetherspoonsPreferred", { wetherspoonsPreferred: "yes" }],
    ["an unknown drink category", { drinkCategory: "spirits" }],
    ["an unknown area focus", { areaFocus: "covent-garden" }],
    ["a non-string area focus", { areaFocus: 42 }],
  ])("still rejects non-null malformed context: %s", async (_label, context) => {
    const result = await parsePlanGenerationRequest(request({ query: "Clapham classics", context }), NOW);

    expect(result).toEqual({
      ok: false,
      code: "MALFORMED_REQUEST",
      message: "Night Context is invalid.",
      status: 400,
    });
  });
});
