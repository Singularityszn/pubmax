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
  process.env.SUPABASE_URL = "https://stub.supabase.co";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "stub-key";
  delete process.env.RATE_LIMIT_STRICT;
});

afterAll(() => {
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  delete process.env.RATE_LIMIT_STRICT;
});

describe("isLimited durable timeout", () => {
  it("bounds the durable RPC with an abort signal and degrades when it fires", async () => {
    const { isLimited, RATE_LIMIT_RPC_TIMEOUT_MS } = await loadPintDrops();
    let captured: AbortSignal | undefined;
    rpc.mockImplementation(() => ({
      abortSignal(signal: AbortSignal) {
        captured = signal;
        // A hung database answers only through the abort.
        return Promise.resolve({ data: null, error: { message: "AbortError: signal timed out" } });
      },
    }));
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});

    await isLimited("local:t", "durable:t", 8, 60_000);

    expect(captured).toBeInstanceOf(AbortSignal);
    expect(RATE_LIMIT_RPC_TIMEOUT_MS).toBeLessThanOrEqual(5_000);
    expect(failOpenRecords(logSpy)[0]).toMatchObject({ reason: "error", mode: "degraded" });
    vi.restoreAllMocks();
  });
});

describe("isLimited fail-open WARN", () => {
  it("emits a degraded fail_open WARN on a transient durable error", async () => {
    const { isLimited } = await loadPintDrops();
    rpc.mockResolvedValue({ data: null, error: { message: "boom" } }); // reason: error
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});

    await isLimited("local:a", "durable:a", 8, 60_000);

    const recs = failOpenRecords(logSpy);
    expect(recs).toHaveLength(1);
    expect(recs[0]).toMatchObject({
      level: "warn",
      event: "rate_limit.fail_open",
      reason: "error",
      mode: "degraded",
      effectiveLimit: 3,
      windowMs: 60_000,
    });
    logSpy.mockRestore();
  });

  it("emits a degraded fail_open WARN when the RPC is missing", async () => {
    const { isLimited } = await loadPintDrops();
    rpc.mockResolvedValue({
      data: null,
      error: { code: "PGRST202", message: "Could not find the function public.check_rate_limit" },
    });
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});

    await isLimited("local:b", "durable:b", 8, 60_000);

    const recs = failOpenRecords(logSpy);
    expect(recs).toHaveLength(1);
    expect(recs[0]).toMatchObject({
      event: "rate_limit.fail_open",
      reason: "missing-rpc",
      mode: "degraded",
      effectiveLimit: 3,
    });
    logSpy.mockRestore();
  });

  it("does NOT emit fail_open when the durable limiter answers", async () => {
    const { isLimited } = await loadPintDrops();
    rpc.mockResolvedValue({ data: false, error: null });
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});

    const limited = await isLimited("local:c", "durable:c", 8, 60_000);

    expect(limited).toBe(false);
    expect(failOpenRecords(logSpy)).toHaveLength(0);
    logSpy.mockRestore();
  });

  it("refuses silently when a fail-closed caller opts out of outage logs", async () => {
    const { isLimited } = await loadPintDrops();
    rpc.mockResolvedValue({ data: null, error: { message: "boom" } });
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await isLimited("local:quiet", "durable:quiet", 8, 60_000, { failClosed: true, silent: true })).toBe(true);
    expect(errorSpy).not.toHaveBeenCalled();
    errorSpy.mockRestore();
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
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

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

  it("keeps a shared read key at its own limit while a write key still gets 3", async () => {
    const { isLimited } = await loadPintDrops();
    const { GET } = await import("@/app/api/pint-drops/census/route");
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    rpc.mockResolvedValue({ data: null, error: { message: "connection reset" } });

    const statuses: number[] = [];
    for (let i = 0; i < 5; i++) {
      statuses.push((await GET(new Request("https://pubmaxxing.com/api/pint-drops/census"))).status);
    }
    expect(statuses).toEqual([200, 200, 200, 200, 200]);

    const writes: boolean[] = [];
    for (let i = 0; i < 4; i++) writes.push(await isLimited("report:w", "report:w"));
    expect(writes).toEqual([false, false, false, true]);
  });
});
