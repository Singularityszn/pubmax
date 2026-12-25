import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

// Durable limiter unit tests — fully offline. supabase-js is mocked so the
// single check_rate_limit RPC round trip can be exercised without a network.
// lib/supabase caches its client at module level, so each test re-imports it
// via vi.resetModules.
const rpc = vi.fn();
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({ rpc }),
}));

async function loadSupabaseLib() {
  vi.resetModules();
  return import("@/lib/supabase");
}

beforeEach(() => {
  rpc.mockReset();
  process.env.SUPABASE_URL = "https://stub.supabase.co";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "stub-key";
  delete process.env.RATE_LIMIT_SALT;
});

afterAll(() => {
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  delete process.env.RATE_LIMIT_SALT;
});

describe("checkRateLimitDurable", () => {
  it("makes ONE RPC round trip with key/limit/window and returns its verdict", async () => {
    const { checkRateLimitDurable } = await loadSupabaseLib();
    rpc.mockResolvedValue({ data: true, error: null });

    expect(await checkRateLimitDurable("drop:ale:abc123")).toBe(true);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("check_rate_limit", {
      p_key: "drop:ale:abc123",
      p_limit: 8,
      p_window_ms: 60_000,
    });
  });
});

describe("hashIp", () => {
  it("is deterministic sha256 hex that never contains the raw IP", async () => {
    const { hashIp } = await loadSupabaseLib();
    const hash = hashIp("203.0.113.7");
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toContain("203.0.113.7");
    expect(hashIp("203.0.113.7")).toBe(hash);
  });

  it("gives every address in one IPv6 /64 the same bucket", async () => {
    const { hashIp } = await loadSupabaseLib();
    expect(hashIp("2001:db8:1:2::a")).toBe(hashIp("2001:db8:1:2:ffff::b"));
    expect(hashIp("2001:db8:1:2::a")).not.toBe(hashIp("2001:db8:1:3::a"));
  });
});
