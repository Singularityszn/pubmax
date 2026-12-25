// A ceiling no header can widen (thermonuclear review P1-3), and a share of it
// no single address can exceed (audit finding
// lib/paidSpendBudget:lane-ceiling-single-shared-allocation).
//
// The route case at the bottom is the one the acceptance line names: 200
// requests carrying 200 DISTINCT `x-forwarded-for` values, which the per-address
// limiter can never refuse because each value is its own bucket, and which the
// deployment ceiling stops reaching the model the moment it is spent.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/serverEnv", () => ({ assertProductionSecrets: () => {} }));

const admissions = vi.hoisted(() => [] as boolean[]);
vi.mock("@/lib/ask/runAsk", () => ({
  runAsk: vi.fn(async (input: { skipModel?: boolean; admitModel?: () => Promise<boolean> }) => {
    admissions.push(!input.skipModel && (await input.admitModel?.() ?? true));
    return { answer: "A quiet one.", citations: [], tools: [] };
  }),
}));

import { POST as ASK_POST } from "@/app/api/ask/route";
import { runAsk } from "@/lib/ask/runAsk";
import {
  PAID_SPEND_DEFAULT_DAILY_BUDGET,
  PAID_SPEND_LANES,
  paidSpendBudgetEnvName,
  paidSpendBudgetKey,
  paidSpendDailyBudget,
} from "@/lib/paidSpendBudget";
import { admitPaidSpend } from "@/lib/paidSpendBudget.server";
import { __resetPintDrops } from "@/lib/pintDrops";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
  vi.mocked(runAsk).mockClear();
  admissions.length = 0;
});

/** A request from one caller address, read the way every paid route reads it. */
function from(address: string, url = "http://localhost/api/ask"): Request {
  return new Request(url, { method: "POST", headers: { "x-real-ip": address } });
}

/** Keyless: no Supabase, so every limiter uses its in-memory budget. */
function keyless(): void {
  __resetPintDrops();
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  delete process.env.ANTHROPIC_API_KEY;
}

describe("the budget key", () => {
  it("gives every lane its own key, so one lane cannot starve another", () => {
    const keys = new Set(PAID_SPEND_LANES.map(paidSpendBudgetKey));
    expect(keys.size).toBe(PAID_SPEND_LANES.length);
  });
});

describe("the ceiling", () => {
  it("ships a positive default for every lane", () => {
    for (const lane of PAID_SPEND_LANES) {
      expect(PAID_SPEND_DEFAULT_DAILY_BUDGET[lane]).toBeGreaterThan(0);
      expect(paidSpendDailyBudget(lane, {})).toBe(PAID_SPEND_DEFAULT_DAILY_BUDGET[lane]);
    }
  });

  it("is operable from the environment, and zero closes one lane", () => {
    expect(paidSpendBudgetEnvName("pub-pal-chat")).toBe("PUBMAX_PAID_SPEND_BUDGET_PUB_PAL_CHAT");
    expect(paidSpendDailyBudget("ask", { PUBMAX_PAID_SPEND_BUDGET_ASK: "25" })).toBe(25);
    expect(paidSpendDailyBudget("ask", { PUBMAX_PAID_SPEND_BUDGET_ASK: "0" })).toBe(0);
  });

  it("keeps the default when an override is not an instruction", () => {
    for (const raw of ["", "  ", "lots", "-1", "12.5", "1e3"]) {
      expect(paidSpendDailyBudget("ask", { PUBMAX_PAID_SPEND_BUDGET_ASK: raw }), raw).toBe(
        PAID_SPEND_DEFAULT_DAILY_BUDGET.ask,
      );
    }
  });
});

describe("the address share", () => {
  it("refuses one address after its share while other addresses still spend the lane", async () => {
    keyless();
    vi.stubEnv("PUBMAX_PAID_SPEND_BUDGET_PUB_LIST_IMPORT", "10");
    for (let call = 0; call < 5; call += 1) {
      expect(await admitPaidSpend("pub-list-import", from("203.0.113.10"))).toBe(true);
    }
    for (let call = 0; call < 5; call += 1) {
      expect(await admitPaidSpend("pub-list-import", from("203.0.113.10"))).toBe(false);
    }
    for (let call = 0; call < 5; call += 1) {
      expect(await admitPaidSpend("pub-list-import", from("198.51.100.20"))).toBe(true);
    }
    expect(await admitPaidSpend("pub-list-import", from("192.0.2.30"))).toBe(false);
  });
});

function askFrom(headers: Record<string, string>, query = "Where is a quiet pint"): Promise<Response> {
  return ASK_POST(
    new Request("http://localhost/api/ask", {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify({ query }),
    }),
  );
}

/** Whether each `runAsk` call so far was allowed the model. */
function askModelCalls(): boolean[] {
  return [...admissions];
}

describe("POST /api/ask under a spent deployment ceiling", () => {
  const BUDGET = 5;
  const REQUESTS = 200;

  beforeEach(() => {
    // One budget per case: the in-memory limiter is module state, so without
    // this the second case starts with the first case's ceiling already spent.
    // Keyless: no Supabase, so the shared limiter uses its in-memory budget.
    // That is the same code path a deployment takes through the durable RPC,
    // and it is what makes this a route test rather than a mock assertion.
    keyless();
    vi.stubEnv("PUBMAX_PAID_SPEND_BUDGET_ASK", String(BUDGET));
  });

  it("withholds the model once the ceiling is spent, however many addresses the caller invents", async () => {
    const statuses: number[] = [];

    for (let index = 0; index < REQUESTS; index += 1) {
      // A distinct, well-formed address on every request. Under the old
      // reading this bought a fresh 10-per-minute budget each time.
      const address = `203.0.113.${index % 256}`;
      const suffix = Math.floor(index / 256);
      const response = await askFrom(
        { "x-forwarded-for": suffix ? `198.51.100.1, ${address}` : address },
        `Where is a quiet pint ${index}`,
      );
      statuses.push(response.status);
    }

    // Every caller is answered: the deterministic tools still work, so a spent
    // ceiling withholds the paid model rather than refusing the question.
    expect(statuses).toEqual(Array(REQUESTS).fill(200));
    // The ceiling let exactly BUDGET calls reach the model and then closed.
    expect(askModelCalls()).toEqual([
      ...Array(BUDGET).fill(true),
      ...Array(REQUESTS - BUDGET).fill(false),
    ]);
  });
});
