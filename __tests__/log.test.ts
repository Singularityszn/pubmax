import { afterEach, describe, expect, it, vi } from "vitest";

import { log, redact } from "@/lib/log";
import { defined } from "@/__tests__/helpers/defined";

// Spy on both console sinks so we can assert the exact single-line JSON payload
// AND which sink an event routes to. Restore after each test so the spies never
// leak into the rest of the suite.
afterEach(() => {
  vi.restoreAllMocks();
});

function spyConsole() {
  return {
    logSpy: vi.spyOn(console, "log").mockImplementation(() => {}),
    errorSpy: vi.spyOn(console, "error").mockImplementation(() => {}),
  };
}

describe("log", () => {
  it("scrubs named production secret env values embedded in error strings", () => {
    const { errorSpy } = spyConsole();
    log("error", "test.scrub", { error: "ADMIN_TOKEN=hunter2 CRON_SECRET=xyz" });
    const line = defined(errorSpy.mock.calls[0])[0] as string;
    expect(line).not.toContain("hunter2");
    expect(line).not.toContain("xyz");
    expect(line).toContain("ADMIN_TOKEN=[redacted]");
  });
});

describe("redact", () => {
  it("masks obviously-sensitive keys but keeps the field present", () => {
    const out = redact({
      token: "abc",
      apiKey: "k",
      password: "p",
      authorization: "Bearer x",
      cookie: "sid=1",
      serviceRoleKey: "srk",
      ip: "1.2.3.4",
      error: "safe message",
      status: 503,
    });
    expect(out.token).toBe("[redacted]");
    expect(out.apiKey).toBe("[redacted]");
    expect(out.password).toBe("[redacted]");
    expect(out.authorization).toBe("[redacted]");
    expect(out.cookie).toBe("[redacted]");
    expect(out.serviceRoleKey).toBe("[redacted]");
    expect(out.ip).toBe("[redacted]");
    // Safe fields pass through untouched.
    expect(out.error).toBe("safe message");
    expect(out.status).toBe(503);
  });
});
