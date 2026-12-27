import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Fail-open observability: when the durable Supabase limiter cannot answer,
// isLimited() drops to the in-memory budget AND emits ONE structured WARN
// (event "rate_limit.fail_open") so an operator can alert on it. supabase-js is
// mocked so the check_rate_limit RPC outcome is fully controllable offline.
const rpc = vi.fn();
// Like the real query builder, the RPC result is awaitable and takes an abort
// signal; a test that shapes its own builder keeps it.
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    rpc: (...args: unknown[]) => {
      const result = rpc(...args);
      if (result && typeof result.abortSignal === "function") return result;
      return Object.assign(Promise.resolve(result), { abortSignal: () => Promise.resolve(result) });
    },
  }),
}));

vi.mock("@/lib/dutyCensus.server", () => ({ loadDutyCensusCount: async () => 7 }));

async function loadPintDrops() {
  vi.resetModules();
  return import("@/lib/pintDrops");
}

function failOpenRecords(spy: { mock: { calls: unknown[][] } }): Record<string, unknown>[] {
  return spy.mock.calls
    .map((c: unknown[]) => {
      try {
        return JSON.parse(String(c[0])) as Record<string, unknown>;
      } catch {
        return null;
      }
    })
    .filter((r): r is Record<string, unknown> => r != null && r.event === "rate_limit.fail_open");
}

beforeEach(() => {
  rpc.mockReset();
  vi.stubEnv("PUBMAX_ALERT_WEBHOOK_URL", "");
  process.env.SUPABASE_URL = "https://stub.supabase.co";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "stub-key";
  delete process.env.RATE_LIMIT_STRICT;
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

afterAll(() => {
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  delete process.env.RATE_LIMIT_STRICT;
});

describe("isLimited durable timeout", () => {
  function pendingCheck() {
    const controller = new AbortController();
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(controller.signal);
    const late = Promise.withResolvers<{ data: boolean; error: null }>();
    const abortSignal = vi.fn(() => late.promise);
    rpc.mockReturnValue({ abortSignal });
    const logs = vi.spyOn(console, "log").mockImplementation(() => {});
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    return { controller, timeout, late, abortSignal, logs, errors };
  }

  it.each(["on time", "delayed"])("refuses a late admission in strict mode with the timer %s", async (timer) => {
    process.env.RATE_LIMIT_STRICT = "1";
    const { isLimited, RATE_LIMIT_RPC_TIMEOUT_MS } = await loadPintDrops();
    const { controller, late, logs, errors } = pendingCheck();
    const clock = vi.spyOn(performance, "now").mockReturnValue(0);
    const verdict = isLimited("local:t", "durable:t", 8, 60_000);
    if (timer === "on time") controller.abort(new DOMException("deadline", "TimeoutError"));
    else clock.mockReturnValue(RATE_LIMIT_RPC_TIMEOUT_MS + 1);
    late.resolve({ data: false, error: null });
    expect(await verdict).toBe(true);
    expect(failOpenRecords(logs)).toHaveLength(0);
    expect(errors).not.toHaveBeenCalled();
    expect(logs).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(logs.mock.calls[0]?.[0]))).toMatchObject({ event: "rate_limit.fail_closed", timedOut: true });
  });

  it("uses the fallback at the deadline even when the transport returns a late refusal", async () => {
    const { isLimited, RATE_LIMIT_RPC_TIMEOUT_MS } = await loadPintDrops();
    const { controller, timeout, late, abortSignal, logs, errors } = pendingCheck();
    const verdict = isLimited("local:t", "durable:t", 8, 60_000);
    expect(RATE_LIMIT_RPC_TIMEOUT_MS).toBe(2_500);
    expect(timeout).toHaveBeenCalledWith(RATE_LIMIT_RPC_TIMEOUT_MS);
    expect(abortSignal).toHaveBeenCalledWith(controller.signal);
    controller.abort(new DOMException("deadline", "TimeoutError"));
    late.resolve({ data: true, error: null });

    expect(await verdict).toBe(false);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(failOpenRecords(logs)).toMatchObject([{
      reason: "error", mode: "degraded", timedOut: true, durationMs: expect.any(Number),
    }]);
    expect(errors).not.toHaveBeenCalled();
  });
});

describe("isLimited fail-open WARN", () => {
  it("reports the full local budget on a shared read", async () => {
    const { isLimited } = await loadPintDrops();
    rpc.mockResolvedValue({ data: null, error: { message: "connection reset" } });
    const logs = vi.spyOn(console, "log").mockImplementation(() => {});
    await isLimited("local:r", "durable:r", 30, 60_000, { read: true });
    expect(failOpenRecords(logs)).toMatchObject([{ mode: "full", effectiveLimit: 30 }]);
  });

  it("does NOT emit fail_open for a fail-CLOSED caller (it refuses instead)", async () => {
    const { isLimited } = await loadPintDrops();
    rpc.mockResolvedValue({ data: null, error: { message: "boom" } });
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});

    const limited = await isLimited("local:d", "durable:d", 8, 60_000, { failClosed: true });

    expect(limited).toBe(true);
    expect(failOpenRecords(logSpy)).toHaveLength(0);
    logSpy.mockRestore();
  });
});

describe("degraded-mode canary", () => {
  it("bounds one client to 3 a window, keeps other clients open, alerts once and lifts on recovery", async () => {
    const { isLimited } = await loadPintDrops();
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubEnv("PUBMAX_ALERT_WEBHOOK_URL", "https://hooks.example.com/alert");
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);
    rpc.mockResolvedValue({ data: null, error: { message: "connection reset" } });

    const verdicts: boolean[] = [];
    for (let i = 0; i < 5; i++) verdicts.push(await isLimited("local:alice", "durable:alice", 8, 60_000));
    expect(verdicts).toEqual([false, false, false, true, true]);
    expect(await isLimited("local:bob", "durable:bob", 8, 60_000)).toBe(false);

    const bodies = fetchMock.mock.calls.map((call) => String((call as unknown as [string, RequestInit])[1].body));
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toContain("rate_limit.fail_open");

    rpc.mockResolvedValue({ data: false, error: null });
    expect(await isLimited("local:alice", "durable:alice", 8, 60_000)).toBe(false);
  });
});
