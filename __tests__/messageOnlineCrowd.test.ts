import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("@/lib/messageAuth", () => ({
  requireLinkedActor: async (request: Request) => {
    const userId = request.headers.get("authorization")?.replace("Bearer ", "") ?? "";
    return userId ? { ok: true, userId, handle: userId } : { ok: false, status: 401, error: "Sign in." };
  },
}));
vi.mock("@/lib/profileOwnership", () => ({ gateHandleAction: async () => ({ allowed: true }) }));
vi.mock("@/lib/messageSafety.server", () => ({ messageSuspendedRefusal: async () => null }));
vi.mock("@/lib/messageOnlineStore.server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/messageOnlineStore.server")>();
  return { ...actual, messageOnlineStore: () => actual.memoryMessageOnlineStore, readOnlineHandles: async () => [] };
});
vi.mock("@/lib/supabase", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/supabase")>(), isSupabaseConfigured: () => false,
}));
import { POST } from "@/app/api/message-online/route";
import { __resetPintDrops } from "@/lib/pintDrops";
import { memoryMessageOnlineStore, resetMemoryMessageOnlineStore } from "@/lib/messageOnlineStore.server";

beforeEach(() => { __resetPintDrops(); resetMemoryMessageOnlineStore(); vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

it("keeps thirty accounts online on one address for two minutes", async () => {
  const start = Date.parse("2026-12-12T12:00:00Z");
  const accounts = Array.from({ length: 30 }, (_, index) => `account${index}`);
  for (const offset of [0, 45_000, 90_000, 120_000]) {
    vi.setSystemTime(start + offset);
    const responses = await Promise.all(accounts.map((account) => POST(new Request("http://localhost/api/message-online", {
      method: "POST", headers: { authorization: `Bearer ${account}`, "x-forwarded-for": "192.0.2.9", "content-type": "application/json" },
      body: '{"action":"beat"}',
    }))));
    expect(responses.map((response) => response.status)).toEqual(accounts.map(() => 200));
  }
  const states = await memoryMessageOnlineStore.read(accounts);
  expect(states.size).toBe(30);
  for (const account of accounts) expect(Date.now() - Date.parse(states.get(account)!.lastSeenAt!)).toBeLessThan(75_000);
});

it("bounds reads from one account even when it beats in a tight loop", async () => {
  vi.setSystemTime(new Date("2026-12-12T12:00:00Z"));
  const responses = await Promise.all(Array.from({ length: 61 }, () => POST(new Request("http://localhost/api/message-online", {
    method: "POST", headers: { authorization: "Bearer oneaccount", "x-forwarded-for": "192.0.2.9", "content-type": "application/json" },
    body: '{"action":"beat"}',
  }))));
  expect(responses.filter((response) => response.status === 200)).toHaveLength(60);
  expect(responses.filter((response) => response.status === 429)).toHaveLength(1);
});
