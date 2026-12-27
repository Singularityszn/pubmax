import { afterEach, describe, expect, it, vi } from "vitest";

const supabaseHarness = vi.hoisted(() => ({
  requireSupabaseAdmin: vi.fn(() => ({ tag: "admin-client" })),
}));

vi.mock("@/lib/supabase", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/supabase")>();
  return { ...actual, requireSupabaseAdmin: supabaseHarness.requireSupabaseAdmin };
});

import {
  createFailSoftGuard,
  isMissingTableSchema,
  isUniqueViolation,
  missingTables,
  readInChunks,
  selectStore,
} from "@/lib/storeBackend";

describe("storeBackend", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("selectStore prefers supabase when configured", () => {
    type Backend = { kind: "memory" | "supabase" };
    const memory: Backend = { kind: "memory" };
    const supabase: Backend = { kind: "supabase" };
    const prevUrl = process.env.SUPABASE_URL;
    const prevKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    try {
      delete process.env.SUPABASE_URL;
      delete process.env.SUPABASE_SERVICE_ROLE_KEY;
      expect(selectStore(memory, supabase)).toBe(memory);
      process.env.SUPABASE_URL = "https://example.supabase.co";
      process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role";
      expect(selectStore(memory, supabase)).toBe(supabase);
    } finally {
      if (prevUrl === undefined) delete process.env.SUPABASE_URL;
      else process.env.SUPABASE_URL = prevUrl;
      if (prevKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
      else process.env.SUPABASE_SERVICE_ROLE_KEY = prevKey;
    }
  });

  it("selectStore refuses the process-memory fallback where a durable store is required", () => {
    // A rotated key that fails the role check reads as unconfigured. Falling back would
    // answer 200 to a write that evaporates on the next cold start, so the seam throws.
    type Backend = { kind: "memory" | "supabase" };
    const memory: Backend = { kind: "memory" };
    const supabase: Backend = { kind: "supabase" };
    const prevUrl = process.env.SUPABASE_URL;
    const prevKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const prevVercelEnv = process.env.VERCEL_ENV;
    try {
      delete process.env.SUPABASE_URL;
      delete process.env.SUPABASE_SERVICE_ROLE_KEY;
      process.env.VERCEL_ENV = "production";
      expect(() => selectStore(memory, supabase)).toThrow(
        /durable store required in production/,
      );
      delete process.env.VERCEL_ENV;
      expect(selectStore(memory, supabase)).toBe(memory);
    } finally {
      if (prevUrl === undefined) delete process.env.SUPABASE_URL;
      else process.env.SUPABASE_URL = prevUrl;
      if (prevKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
      else process.env.SUPABASE_SERVICE_ROLE_KEY = prevKey;
      if (prevVercelEnv === undefined) delete process.env.VERCEL_ENV;
      else process.env.VERCEL_ENV = prevVercelEnv;
    }
  });

  it("selectStore takes the memory backend while `next build` prerenders", () => {
    // `next build` sets NODE_ENV=production, so a runner with no Supabase keys
    // satisfies isDeployedProduction() and the seam used to throw over /today,
    // which reads the weather snapshot store at prerender. A build serves no
    // request, so nothing it writes can be lost. The guarantee that stays is the
    // last assertion here: at request time, VERCEL_ENV=production still refuses.
    type Backend = { kind: "memory" | "supabase" };
    const memory: Backend = { kind: "memory" };
    const supabase: Backend = { kind: "supabase" };
    vi.stubEnv("SUPABASE_URL", "");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("VERCEL_ENV", "");
    vi.stubEnv("NEXT_PHASE", "phase-production-build");
    expect(selectStore(memory, supabase)).toBe(memory);

    // A deployed Vercel Production process refuses however it was started.
    // NEXT_PHASE is an ordinary environment variable and a Vercel dashboard
    // variable applies to Build and Runtime alike, so one operator setting it
    // there would otherwise return the whole app to the process-memory
    // fallback: every write answering 200 and evaporating on the next cold
    // start. The production check comes first; every escape sits below it.
    vi.stubEnv("VERCEL_ENV", "production");
    expect(() => selectStore(memory, supabase)).toThrow(
      /durable store required in production/,
    );

    // Serving a request is not a build either: Next never sets the build phase
    // on a server, so the refusal is exactly where it was.
    vi.stubEnv("NEXT_PHASE", "");
    expect(() => selectStore(memory, supabase)).toThrow(
      /durable store required in production/,
    );
  });

  it("detects missing-table PostgREST shapes", () => {
    const miss = missingTables("price_confirms");
    expect(
      miss(new Error("Could not find the table 'public.price_confirms' in the schema cache")),
    ).toBe(true);
    expect(miss(new Error('relation "public.price_confirms" does not exist'))).toBe(true);
    expect(isMissingTableSchema(new Error("Could not find the table 'public.plans' in the schema cache"), ["plans", "plan_stops"])).toBe(true);
    expect(miss(new Error("permission denied"))).toBe(false);
  });

  it.each([
    ["an outage (PGRST002)", "Could not query the database for the schema cache. Retrying."],
    ["another table (PGRST205)", "Could not find the table 'public.plans' in the schema cache"],
    ["a missing column (PGRST204)", "Could not find the 'note' column of 'price_confirms' in the schema cache"],
    ["a missing function (PGRST202)", "Could not find the function public.confirm_price(p_id) in the schema cache"],
  ])("does not read %s as a missing table", (_label, message) => {
    expect(missingTables("price_confirms")(new Error(message))).toBe(false);
  });
});

describe("readInChunks", () => {
  const ids = (count: number) => Array.from({ length: count }, (_, at) => `id-${at}`);

  it("reads 100 ids a request, four requests at a time, and keeps the order", async () => {
    const sizes: number[] = [];
    let inFlight = 0;
    let most = 0;
    const rows = await readInChunks(ids(950), async (chunk) => {
      sizes.push(chunk.length);
      inFlight += 1;
      most = Math.max(most, inFlight);
      await Promise.resolve();
      inFlight -= 1;
      return chunk;
    });

    expect(rows).toEqual(ids(950));
    expect(sizes).toEqual([100, 100, 100, 100, 100, 100, 100, 100, 100, 50]);
    expect(most).toBe(4);
  });

  it("fails the whole read when one chunk fails, and stops asking", async () => {
    const started: string[] = [];
    const read = readInChunks(ids(950), async (chunk) => {
      started.push(chunk[0]!);
      if (chunk[0] === "id-100") throw new Error("gateway refused");
      return chunk;
    });

    await expect(read).rejects.toThrow("gateway refused");
    expect(started.length).toBeLessThan(10);
  });

  it("fails the whole read when its deadline passes, and stops asking", async () => {
    const deadline = new AbortController();
    const started: string[] = [];
    const read = readInChunks(ids(950), async (chunk) => {
      started.push(chunk[0]!);
      if (chunk[0] === "id-100") deadline.abort(new Error("too slow"));
      return chunk;
    }, deadline.signal);

    await expect(read).rejects.toThrow("too slow");
    expect(started.length).toBeLessThan(10);
  });
});

describe("createFailSoftGuard", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("routes a missing-table error to onSchemaMiss and warns once (deduped)", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const guardObj = createFailSoftGuard({
      tag: "test-store",
      tables: ["widgets", "gadgets"],
      migrationHint: "apply migration 9999",
    });
    const schemaMiss = () =>
      Promise.reject(new Error("Could not find the table 'public.widgets' in the schema cache"));
    const run = async () => {
      await schemaMiss();
      return "durable";
    };
    const first = await guardObj.guard<string>({
      context: "read",
      run,
      onSchemaMiss: async () => "memory",
      onError: () => "soft",
    });
    const second = await guardObj.guard<string>({
      context: "read",
      run,
      onSchemaMiss: async () => "memory",
      onError: () => "soft",
    });
    expect(first).toBe("memory");
    expect(second).toBe("memory");
    // One warn per context for the whole guard lifetime (deduped).
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining("applying schema-miss policy"),
      expect.any(String),
    );
    // resetWarnings re-arms the dedupe.
    guardObj.resetWarnings();
    await guardObj.guard<string>({
      context: "read",
      run,
      onSchemaMiss: async () => "memory",
      onError: () => "soft",
    });
    expect(warnSpy).toHaveBeenCalledTimes(2);
  });

  it("logs with the bound tag then returns onError for a non-schema error", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const guardObj = createFailSoftGuard({
      tag: "test-store",
      tables: "widgets",
      migrationHint: "apply migration 9999",
    });
    const result = await guardObj.guard<string>({
      context: "read",
      run: async () => {
        throw new Error("connection reset");
      },
      onSchemaMiss: async () => "memory",
      message: "read failed — returning empty",
      onError: () => "soft",
    });
    expect(result).toBe("soft");
    expect(errorSpy).toHaveBeenCalledWith(
      "[test-store] read failed — returning empty:",
      "connection reset",
    );
  });

  it("rethrows a non-schema error when no onError is given", async () => {
    const guardObj = createFailSoftGuard({
      tag: "test-store",
      tables: "widgets",
      migrationHint: "apply migration 9999",
    });
    await expect(
      guardObj.guard<string>({
        context: "write",
        run: async () => {
          throw new Error("boom");
        },
        onSchemaMiss: async () => "memory",
      }),
    ).rejects.toThrow("boom");
  });

  it("recognises only Postgres unique_violation 23505", () => {
    expect(isUniqueViolation({ code: "23505" })).toBe(true);
    expect(isUniqueViolation({ code: "23503" })).toBe(false);
    expect(isUniqueViolation({})).toBe(false);
    expect(isUniqueViolation(null)).toBe(false);
    expect(isUniqueViolation(undefined)).toBe(false);
    const messageOnly: { code?: string; message?: string } = {
      message: "duplicate key value violates unique constraint",
    };
    expect(isUniqueViolation(messageOnly)).toBe(false);
  });
});
