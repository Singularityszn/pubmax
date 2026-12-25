import { describe, expect, it } from "vitest";

import {
  ukBaseRestoreFailureNotice,
  ukBaseRestoreFor,
} from "@/lib/pubMap";

describe("ukBaseRestoreFor", () => {
  it("still restores a base pub when the link has no at= hint", () => {
    expect(ukBaseRestoreFor("venue-uk-n311153571", "?sel=venue-uk-n311153571")).toEqual({
      id: "venue-uk-n311153571",
      hint: null,
    });
  });
});

describe("ukBaseRestoreFailureNotice", () => {
  it("names an unreadable pack as a failed lookup, not an unknown pub", () => {
    expect(ukBaseRestoreFailureNotice("unavailable")).toBe("lookup-failed");
  });
});
