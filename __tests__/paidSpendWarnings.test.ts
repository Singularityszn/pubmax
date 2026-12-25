import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const database = vi.hoisted(() => ({
  hits: new Map<string, string[]>(),
  unavailable: false,
  readUnavailable: false,
  claimUnavailable: false,
  readWait: null as Promise<void> | null,
}));

// The database boundary stores the same rolling timestamp rows as the public RPC.
// Both app instances below share it, but do not share an alert sink.
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    rpc: (_name: string, args: { p_key: string; p_limit: number; p_window_ms: number }) => ({
      abortSignal: async () => {
        if (database.unavailable || (database.claimUnavailable && !args.p_key.startsWith("paid-spend:"))) {
          return { data: null, error: { message: "offline" } };
        }
        const now = Date.now();
        const live = (database.hits.get(args.p_key) ?? [])
          .filter((hit) => Date.parse(hit) > now - args.p_window_ms);
        const limited = live.length >= args.p_limit;
        if (!limited) live.push(new Date(now).toISOString());
        database.hits.set(args.p_key, live);
        return { data: limited, error: null };
      },
    }),
    from: () => ({
      select: () => ({
        eq: (_column: string, key: string) => ({
          abortSignal: () => ({
            maybeSingle: async () => {
              await database.readWait;
              return database.unavailable || database.readUnavailable
                ? { data: null, error: { message: "offline" } }
                : { data: { hits: database.hits.get(key) ?? [] }, error: null };
            },
          }),
        }),
      }),
    }),
  }),
}));

const webhook = vi.fn(async () => new Response(null, { status: 204 }));

async function instance() {
  vi.resetModules();
  return import("@/lib/paidSpendBudget.server");
}

beforeEach(() => {
  database.hits.clear();
  database.unavailable = false;
  database.readUnavailable = false;
  database.claimUnavailable = false;
  database.readWait = null;
  webhook.mockClear();
  vi.stubEnv("SUPABASE_URL", "https://example.supabase.co");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-service-key");
  vi.stubEnv("PUBMAX_PAID_SPEND_BUDGET_ASK", "10");
  vi.stubEnv("PUBMAX_ALERT_WEBHOOK_URL", "https://example.com/test-webhook");
  vi.stubGlobal("fetch", webhook);
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(async () => {
  await new Promise<void>((resolve) => setImmediate(resolve));
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function seed(count: number, at = Date.now()) {
  database.hits.set("paid-spend:ask", Array(count).fill(new Date(at).toISOString()));
}

function messages(): string[] {
  return webhook.mock.calls.map((call) => {
    const [, init] = call as unknown as [string, RequestInit];
    return JSON.parse(String(init.body)).content as string;
  });
}

describe("paid request-cap warnings", () => {
  it("escalates at 90 percent and retains the existing ceiling refusal", async () => {
    seed(8);
    const { paidSpendBudgetRefusal } = await instance();
    expect(await paidSpendBudgetRefusal("ask")).toBeNull();
    await vi.waitFor(() => expect(messages()).toHaveLength(1));
    expect(messages()[0]).toContain("9/10 requests in the rolling 24-hour window (90% warning, 1 request remaining)");
    expect(await paidSpendBudgetRefusal("ask")).toBeNull();
    const refused = await paidSpendBudgetRefusal("ask");
    expect(refused?.status).toBe(429);
    expect(await refused?.json()).toMatchObject({ code: "DAILY_BUDGET_SPENT", retryable: true });
    expect(messages().filter((message) => message.includes("near_cap"))).toHaveLength(1);
  });

  it("continues to fail closed when the durable limiter is unavailable", async () => {
    database.unavailable = true;
    const { paidSpendBudgetRefusal } = await instance();
    expect((await paidSpendBudgetRefusal("ask"))?.status).toBe(429);
    expect(messages().filter((message) => message.includes("near_cap"))).toEqual([]);
  });
});
