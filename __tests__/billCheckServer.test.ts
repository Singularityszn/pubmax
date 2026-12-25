// The bill check's model call and its background run (lib/billCheck.server.ts).
//
// The read goes through the SAME JSON lane as the board reader
// (lib/claudeJson.server.ts): Claude, strict JSON schema, one client. The run spends its own paid lane, records only the verdict and the
// lines it needs, and grants `receipt` on a match and nothing else.

import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";

vi.mock("server-only", () => ({}));

const logged = vi.hoisted(() => [] as Array<{ level: string; event: string; fields: unknown }>);
vi.mock("@/lib/log", () => ({
  log: (level: string, event: string, fields: unknown) => {
    logged.push({ level, event, fields });
  },
}));

import { __resetBillChecks, memoryBillCheckStore, type BillCheckRecord, type BillCheckStore } from "@/lib/billCheckStore";
import { readBillPhoto, runBillCheck, runBillChecks, type BillCheckRun } from "@/lib/billCheck.server";
import { __resetPintDrops, addPintDrop, findPintDropsByIds, grantPintDropReceipt } from "@/lib/pintDrops";
import { claudeJsonResponse } from "@/__tests__/helpers/claudeWire";

const KEYED = { ANTHROPIC_API_KEY: "test-key" };
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
const modelAnswer = claudeJsonResponse;

const BILL = {
  venue_name: "The Blackfriar",
  date: "2026-11-05",
  lines: [
    { name: "Guinness", price_gbp: 6.2 },
    { name: "Crisps", price_gbp: 1.5 },
  ],
};

describe("readBillPhoto", () => {
  it("answers failed on a provider error or an answer it cannot parse", async () => {
    expect(
      await readBillPhoto(JPEG, { env: KEYED, fetcher: vi.fn(async () => new Response("no", { status: 502 })) }),
    ).toEqual({ status: "failed" });
    expect(
      await readBillPhoto(JPEG, { env: KEYED, fetcher: vi.fn(async () => modelAnswer("Guinness £6.20")) }),
    ).toEqual({ status: "failed" });
    expect(
      await readBillPhoto(JPEG, { env: KEYED, fetcher: vi.fn(async () => modelAnswer(BILL, "refusal")) }),
    ).toEqual({ status: "failed" });
  });
});

function memoryChecks(): BillCheckStore & { records: BillCheckRecord[] } {
  const records: BillCheckRecord[] = [];
  return {
    ...memoryBillCheckStore,
    records,
    async record(input) {
      const stored = await memoryBillCheckStore.record(input);
      records.push(stored);
      return stored;
    },
  };
}

const PHOTO = new File([JPEG], "bill.jpg", { type: "image/jpeg" });

function run(over: Partial<BillCheckRun> = {}): BillCheckRun {
  return { photo: PHOTO, venueId: "venue-1vle947", priceGbp: 6.2, drink: "Guinness", pintDropId: "drop-1", ...over };
}

describe("runBillCheck", () => {
  let checks: ReturnType<typeof memoryChecks>;
  let grantReceipt: Mock<(pintDropId: string) => Promise<boolean>>;
  let signal: Mock<() => void>;
  let admit: Mock<(lane: string) => Promise<boolean>>;
  let prepare: Mock<(photo: File) => Promise<Buffer>>;

  beforeEach(() => {
    __resetBillChecks();
    logged.length = 0;
    checks = memoryChecks();
    grantReceipt = vi.fn(async () => true);
    signal = vi.fn();
    admit = vi.fn(async () => true);
    prepare = vi.fn(async () => JPEG);
  });

  const deps = (fetcher: typeof fetch, env: Record<string, string | undefined> = KEYED) => ({
    env,
    fetcher,
    admit,
    prepare,
    store: checks,
    grantReceipt,
    signal,
    venueNames: async () => ["The Blackfriar"],
    now: () => Date.parse("2026-11-06T12:00:00Z"),
  });

  it("grants receipt on a match, records the matching line alone, and nudges the map", async () => {
    const outcome = await runBillCheck(run(), deps(vi.fn(async () => modelAnswer(BILL))));

    expect(outcome).toBe("match");
    expect(admit).toHaveBeenCalledWith("bill-read");
    expect(checks.records).toEqual([
      expect.objectContaining({
        pintDropId: "drop-1",
        venueId: "venue-1vle947",
        priceGbp: 6.2,
        result: "match",
        lines: [{ name: "Guinness", priceGbp: 6.2 }],
      }),
    ]);
    expect(grantReceipt).toHaveBeenCalledWith("drop-1");
    expect(signal).toHaveBeenCalledTimes(1);
  });

  it("grants nothing for a bill from another pub, and stores neither its pub nor its date", async () => {
    const outcome = await runBillCheck(
      run(),
      deps(vi.fn(async () => modelAnswer({ ...BILL, venue_name: "The Crown" }))),
    );

    expect(outcome).toBe("mismatch");
    expect(grantReceipt).not.toHaveBeenCalled();
    expect(JSON.stringify(checks.records)).not.toMatch(/Crown|Blackfriar|2026-11-05/);
  });

  it.each([
    { serving: "330ml", expected: "match" },
    { serving: "pint", expected: "mismatch" },
  ])("compares the custom serving before granting receipt for $serving", async ({ serving, expected }) => {
    const outcome = await runBillCheck(
      run({ priceGbp: 3.5, measure: "other", measureLabel: "330ml" }),
      deps(vi.fn(async () => modelAnswer({ ...BILL, lines: [{ name: `Guinness ${serving}`, price_gbp: 3.5 }] }))),
    );
    expect(outcome).toBe(expected);
    expect(checks.records[0]).toMatchObject({ result: expected });
    expect(grantReceipt).toHaveBeenCalledTimes(expected === "match" ? 1 : 0);
  });

  it("reads nothing and records nothing when the lane's day is spent", async () => {
    admit.mockResolvedValueOnce(false);
    const fetcher = vi.fn();
    expect(await runBillCheck(run(), deps(fetcher as unknown as typeof fetch))).toBe("budget-spent");
    expect(fetcher).not.toHaveBeenCalled();
    expect(checks.records).toEqual([]);
    expect(grantReceipt).not.toHaveBeenCalled();
  });

  it("reads one Round bill once and judges each promoted observation separately", async () => {
    const fetcher = vi.fn(async () => modelAnswer({
      ...BILL,
      lines: [...BILL.lines, { name: "Merlot 175ml", price_gbp: 7.5 }],
    }));
    const observations = [
      { venueId: "venue-1vle947", communityPriceId: "round-beer", communityPriceSubmittedAt: 1_793_900_000_000,
        drink: "Guinness pint", priceGbp: 6.2, roundSource: { spendId: "round-spend", lineIndex: 0 } },
      { venueId: "venue-1vle947", communityPriceId: "round-wine", communityPriceSubmittedAt: 1_793_900_000_000,
        drink: "Merlot 175ml", priceGbp: 4.5, roundSource: { spendId: "round-spend", lineIndex: 1 } },
    ];
    expect(await runBillChecks(PHOTO, observations, deps(fetcher))).toEqual(["match", "mismatch"]);
    expect(checks.records).toEqual([
      expect.objectContaining({ communityPriceId: "round-beer", result: "match", lines: [{ name: "Guinness", priceGbp: 6.2 }] }),
      expect.objectContaining({ communityPriceId: "round-wine", result: "mismatch" }),
    ]);
    expect(await checks.listMismatchesForReview()).toMatchObject([{ communityPriceId: "round-wine" }]);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(admit).toHaveBeenCalledTimes(1);
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(grantReceipt).not.toHaveBeenCalled();
    expect(await runBillChecks(PHOTO, observations, deps(fetcher))).toEqual(["already-checked", "already-checked"]);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(admit).toHaveBeenCalledTimes(1);
  });

  it("recovers a stored match without paying for a second read on a paired retry", async () => {
    const fetcher = vi.fn(async () => modelAnswer(BILL));
    __resetPintDrops();
    addPintDrop({
      id: "drop-1", venueId: "venue-1vle947", handle: "billed_drinker", drink: "Guinness",
      measure: "pint", priceGbp: 6.2, priceEvidence: "unchecked", passedDownNote: "", era: "",
      provenance: "contributor", status: "visible", visibility: "public", createdAt: "2026-11-05T19:30:00.000Z",
    });
    grantReceipt.mockImplementation(async (id) => grantPintDropReceipt(id));
    grantReceipt.mockRejectedValueOnce(new Error("update failed"));
    const first = run({ communityPriceId: "price-1", communityPriceSubmittedAt: 1_793_900_000_000 });
    expect(await runBillCheck(first, deps(fetcher))).toBe("failed");
    expect(findPintDropsByIds(["drop-1"]).get("drop-1")?.priceEvidence).toBe("unchecked");
    const retry = { ...first };
    expect(await runBillCheck(retry, deps(fetcher))).toBe("already-checked");
    expect(findPintDropsByIds(["drop-1"]).get("drop-1")?.priceEvidence).toBe("receipt");
    expect(await runBillCheck(retry, deps(fetcher))).toBe("already-checked");
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(admit).toHaveBeenCalledTimes(1);
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(checks.records).toHaveLength(1);
    expect(signal).toHaveBeenCalledTimes(1);
  });

  it("never logs a line, a name or a price read off the bill", async () => {
    await runBillCheck(run({ priceGbp: 4.5 }), deps(vi.fn(async () => modelAnswer(BILL))));
    checks.record = vi.fn(async () => {
      throw new Error("insert failed");
    });
    await runBillCheck(run(), deps(vi.fn(async () => modelAnswer(BILL))));
    const said = JSON.stringify(logged);
    expect(logged.length).toBeGreaterThan(0);
    expect(said).not.toMatch(/Guinness|Crisps|Blackfriar|6\.2|1\.5|4\.5/);
  });
});
