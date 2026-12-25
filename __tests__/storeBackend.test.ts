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
  missingTables,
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

  it.each([
    ["an outage (PGRST002)", "Could not query the database for the schema cache. Retrying."],
    ["another table (PGRST205)", "Could not find the table 'public.plans' in the schema cache"],
    ["a missing column (PGRST204)", "Could not find the 'note' column of 'price_confirms' in the schema cache"],
    ["a missing function (PGRST202)", "Could not find the function public.confirm_price(p_id) in the schema cache"],
  ])("does not read %s as a missing table", (_label, message) => {
    expect(missingTables("price_confirms")(new Error(message))).toBe(false);
  });
});

describe("createFailSoftGuard", () => {
  afterEach(() => {
    vi.restoreAllMocks();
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
});
