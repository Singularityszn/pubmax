import { describe, expect, it } from "vitest";

import { DELETE, PATCH, POST, PUT } from "@/app/api/[[...unmatched]]/route";

describe("mutating API surface certification", () => {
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
