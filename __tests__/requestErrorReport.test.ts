import { afterEach, describe, expect, it, vi } from "vitest";

import { onRequestError } from "@/instrumentation";
import { reportRequestError } from "@/lib/requestErrorReport";

const posthogCapture = vi.hoisted(() => vi.fn());
vi.mock("@/lib/posthogServer", () => ({ capturePosthogServerEvent: posthogCapture }));

function errorLines(spy: { mock: { calls: unknown[][] } }): Record<string, unknown>[] {
  return spy.mock.calls
    .map((call) => {
      try {
        return JSON.parse(String(call[0])) as Record<string, unknown>;
      } catch {
        return null;
      }
    })
    .filter((line): line is Record<string, unknown> => line != null);
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  posthogCapture.mockClear();
});

describe("reportRequestError", () => {
  it("writes one error line with the route template, type, digest and request id", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const error = Object.assign(new TypeError("row for ripley_the_fox: Key (email)=(a@b.c)"), {
      digest: "4242",
    });

    reportRequestError(
      error,
      {
        path: "/api/profiles/ripley_the_fox?token=abc",
        method: "PATCH",
        headers: { "x-vercel-id": "lhr1::abcd-1792215966-0f1e" },
      },
      { routerKind: "App Router", routePath: "/api/profiles/[handle]", routeType: "route" },
    );

    const [line] = errorLines(consoleError);
    expect(line).toMatchObject({
      level: "error",
      event: "request.unhandled",
      route: "/api/profiles/[handle]",
      routeType: "route",
      method: "PATCH",
      errorType: "TypeError",
      digest: "4242",
      vercelId: "lhr1::abcd-1792215966-0f1e",
    });
    // Neither the request path nor the error message reaches the line.
    const serialized = JSON.stringify(line);
    expect(serialized).not.toContain("ripley_the_fox");
    expect(serialized).not.toContain("a@b.c");
    expect(serialized).not.toContain("token=abc");
  });

  it("accepts a thrown non-Error and a missing context", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    reportRequestError("boom", { path: "/", method: "GET", headers: {} }, {});
    expect(errorLines(consoleError)[0]).toMatchObject({
      event: "request.unhandled",
      route: "unknown",
      errorType: "Error",
    });
  });
});

describe("instrumentation onRequestError", () => {
  it("reports Node request exceptions to existing PostHog tracking without private details", async () => {
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    vi.spyOn(console, "error").mockImplementation(() => {});
    await onRequestError(
      new TypeError("private user email@example.test"),
      { path: "/api/profiles/private-user?token=secret", method: "GET", headers: {} },
      { routePath: "/api/profiles/[handle]", routeType: "route" },
    );
    expect(posthogCapture).toHaveBeenCalledWith(expect.objectContaining({
      event: "$exception",
      properties: {
        $exception_list: [{
          type: "TypeError",
          value: "Redacted (/api/profiles/[handle])",
          stacktrace: {
            type: "raw",
            frames: [expect.objectContaining({
              platform: "node:javascript",
              filename: "__tests__/requestErrorReport.test.ts",
              in_app: true,
            })],
          },
        }],
      },
    }));
    expect(JSON.stringify(posthogCapture.mock.calls)).not.toMatch(/private-user|email@example|token=secret|node_modules/);
    expect(JSON.stringify(posthogCapture.mock.calls)).not.toContain(process.cwd());
  });

  it("keeps only app-relative first-party frames, crash last, and ignores frames forged in the message", async () => {
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(process, "cwd").mockReturnValue("/var/task");
    const error = new TypeError("Plan 4f1c for person@example.com\n    at leak (/var/task/.next/server/x.js:1:1)");
    error.stack = [
      String(error),
      "    at loadPlan (/var/task/.next/server/app/api/plans/[id]/route.js:12:34)",
      "    at async Promise.all (index 0)",
      "    at Module.handler (file:///var/task/.next/server/chunks/123.js:5:6)",
      "    at Object.run (/var/task/node_modules/next/dist/server/base-server.js:1:1)",
      "    at process.processTicksAndRejections (node:internal/process/task_queues:95:5)",
      "    at secret (/home/person/other/app.js:1:1)",
    ].join("\n");

    await onRequestError(error, { path: "/api/plans/4f1c", method: "GET", headers: {} }, { routePath: "/api/plans/[id]", routeType: "route" });

    expect(posthogCapture.mock.calls[0]?.[0].properties.$exception_list).toEqual([{
      type: "TypeError",
      value: "Redacted (/api/plans/[id])",
      stacktrace: {
        type: "raw",
        frames: [
          { platform: "node:javascript", filename: ".next/server/chunks/123.js", function: "Module.handler", lineno: 5, colno: 6, in_app: true },
          { platform: "node:javascript", filename: ".next/server/app/api/plans/[id]/route.js", function: "loadPlan", lineno: 12, colno: 34, in_app: true },
        ],
      },
    }]);
    expect(JSON.stringify(posthogCapture.mock.calls)).not.toMatch(/person|4f1c|leak|node_modules|internal|\/var\/task/);
  });

  it("is exported, reports the error and never throws", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(
      onRequestError(
        new Error("x"),
        { path: "/api/plans/generate", method: "POST", headers: {} },
        { routePath: "/api/plans/generate", routeType: "route" },
      ),
    ).resolves.toBeUndefined();
    expect(errorLines(consoleError).some((line) => line.event === "request.unhandled")).toBe(true);
  });
});
