import { describe, expect, it } from "vitest";

import {
  buildClientErrorReport,
  CLIENT_ERROR_MESSAGE_MAX,
  redactClientErrorText,
} from "@/lib/clientErrorReport";

// GAP 16. The endpoint's whole claim is that a report carries nothing about a
// person, so what is tested here is the redaction itself, class by class of
// value, plus the closed route vocabulary that keeps a URL out by
// construction rather than by a regex hoping to catch one.

const redact = (value: unknown) => redactClientErrorText(value, CLIENT_ERROR_MESSAGE_MAX);

describe("redactClientErrorText", () => {
  it("takes the query string off a URL, and the URL with it", () => {
    expect(redact("Failed to fetch https://pubmaxxing.com/map?sel=venue-123&token=abc"))
      .toBe("Failed to fetch <url>");
  });

  it("names an email rather than carrying one", () => {
    expect(redact("no account for drinker.name+tag@example.co.uk")).toBe("no account for <email>");
  });

  it("removes a bearer token, a JWT, a long hex string and a UUID", () => {
    expect(redact("Authorization: Bearer abc.def.ghi")).toContain("<redacted>");
    expect(redact("bad jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.signature-here"))
      .not.toContain("eyJhbGci");
    expect(redact(`hash ${"a".repeat(40)}`)).not.toContain("a".repeat(40));
    expect(redact("plan 3f2504e0-4f89-11d3-9a0c-0305e82c3301 missing"))
      .toBe("plan <id> missing");
  });
});

describe("buildClientErrorReport", () => {
  it("builds the whole report from a browser's own values", () => {
    expect(
      buildClientErrorReport({
        kind: "unhandledrejection",
        name: "TypeError",
        message: "Failed to fetch",
        path: "/u/some-drinker",
        shell: "native",
      }),
    ).toEqual({
      kind: "unhandledrejection",
      name: "TypeError",
      message: "Failed to fetch",
      // The handle never reaches the report: the closed vocabulary templates it.
      route: "/u/[handle]",
      shell: "native",
    });
  });

  it("answers a null route rather than a path it does not know", () => {
    const report = buildClientErrorReport({
      kind: "error",
      name: "Error",
      message: "boom",
      path: "/some/unknown/surface",
      shell: "web",
    });
    expect(report?.route).toBeNull();
  });
});
