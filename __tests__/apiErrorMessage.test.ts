import { describe, expect, it } from "vitest";

import { errorMessageFrom } from "@/lib/apiErrorMessage";

describe("errorMessageFrom", () => {
  it("turns generic rate-limit errors into retry guidance across API envelopes", () => {
    expect(errorMessageFrom({ error: "Too Many Requests" }, "fallback"))
      .toBe("Wait a moment, then try again.");
    expect(errorMessageFrom({ error: { message: "Too many requests." } }, "fallback"))
      .toBe("Wait a moment, then try again.");
  });
  it("returns a non-empty string error", () => {
    expect(errorMessageFrom({ error: "Couldn't save that." }, "fallback")).toBe(
      "Couldn't save that.",
    );
  });

  it("prefers the screen's own words over the server's general one", () => {
    expect(errorMessageFrom({ error: "Something went wrong. Try again." }, "Couldn't save your price."))
      .toBe("Couldn't save your price.");
  });

  it("returns a legacy nested error message", () => {
    expect(
      errorMessageFrom({ error: { code: "FAILED", message: "Try again." } }, "fallback"),
    ).toBe("Try again.");
  });

  it("uses fallback for an object error without a message", () => {
    expect(errorMessageFrom({ error: { code: "FAILED" } }, "fallback")).toBe("fallback");
  });

  it("uses fallback for a null body", () => {
    expect(errorMessageFrom(null, "fallback")).toBe("fallback");
  });

  it("uses the generic fallback when the fallback is empty", () => {
    expect(errorMessageFrom(null, "")).toBe(
      "Something went wrong. Try again.",
    );
  });
});
