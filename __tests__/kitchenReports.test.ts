// "Is the kitchen still open?" (A1): the closed vocabulary, the read copy, the
// tap rule and the process-memory store behind it.

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/supabase")>();
  return { ...actual, isSupabaseConfigured: () => false, requiresSupabaseStore: () => false };
});

import {
  kitchenReportOwnerFields,
  planKitchenTap,
} from "@/lib/kitchenReports";
import { __resetKitchenReports, memoryKitchenReportsStore } from "@/lib/kitchenReportsStore";

const ALICE = "a1111111-1111-4111-8111-111111111111";
const BOB = "b2222222-2222-4222-8222-222222222222";
const CAROL = "c3333333-3333-4333-8333-333333333333";
const VENUE = "venue-crown";
const T0 = Date.parse("2026-10-30T19:00:00.000Z");
const MIN = 60_000;

describe("the kitchen vocabulary and copy", () => {
  it("exports the word, the minute and whether it was confirmed, never the confirmer", () => {
    const fields = kitchenReportOwnerFields({
      id: "k1",
      venueId: VENUE,
      state: "open",
      reporterUserId: ALICE,
      reportedAt: new Date(T0).toISOString(),
      confirmedBy: BOB,
      confirmedAt: new Date(T0 + MIN).toISOString(),
    });
    expect(fields).toEqual({ id: "k1", venueId: VENUE, state: "open", reportedAt: new Date(T0).toISOString(), confirmed: true });
    expect(JSON.stringify(fields)).not.toContain(BOB);
  });
});

describe("the tap rule", () => {
  const latest = { id: "k1", state: "open" as const, reporterUserId: ALICE, confirmedAt: null };
  it("refuses the reporter's own confirmation, confirms another's once, and takes no third", () => {
    expect(planKitchenTap(latest, "open", ALICE)).toEqual({ kind: "own" });
    expect(planKitchenTap(latest, "open", BOB)).toEqual({ kind: "confirm", id: "k1" });
    expect(planKitchenTap({ ...latest, confirmedAt: "x" }, "open", CAROL)).toEqual({ kind: "already" });
  });
});

describe("the memory store", () => {
  beforeEach(() => __resetKitchenReports());

  it("a matching tap after the window starts a new report rather than confirming a stale one", async () => {
    await memoryKitchenReportsStore.tap({ venueId: VENUE, state: "open", userId: ALICE }, T0);
    expect((await memoryKitchenReportsStore.readLatest(VENUE, T0 + 91 * MIN)).report).toBeNull();
    const late = await memoryKitchenReportsStore.tap({ venueId: VENUE, state: "open", userId: BOB }, T0 + 91 * MIN);
    expect(late.outcome).toBe("reported");
    const read = await memoryKitchenReportsStore.readLatest(VENUE, T0 + 92 * MIN);
    expect(read.report?.reporterUserId).toBe(BOB);
    expect(read.report?.confirmedAt).toBeNull();
  });
});
