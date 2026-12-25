// Real account qualification and preference routes over controlled DB ordering.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const state = vi.hoisted(() => ({
  row: null as Row | null,
  pauseRead: null as (() => Promise<void>) | null,
  writes: 0,
}));
vi.mock("@/lib/supabase", async (original) => ({
  ...(await original<typeof import("@/lib/supabase")>()),
  isSupabaseConfigured: () => true,
  requiresSupabaseStore: () => true,
  requireSupabaseAdmin: () => ({
    from(table: string) {
      expect(table).toBe("step_out_nudge_prefs");
      let operation = "read";
      let patch: Row = {};
      const filters: Array<[string, unknown]> = [];
      const query = {
        select: () => query,
        single: () => query,
        maybeSingle: () => query,
        eq: (key: string, value: unknown) => { filters.push([key, value]); return query; },
        upsert: (row: Row) => { operation = "upsert"; patch = row; return query; },
        update: (row: Row) => { operation = "update"; patch = row; return query; },
        then: async (resolve: (value: unknown) => unknown) => {
          if (operation === "read") {
            const snapshot = state.row ? { ...state.row } : null;
            const pause = state.pauseRead;
            state.pauseRead = null;
            if (pause) await pause();
            return resolve({ data: snapshot, error: null });
          }
          state.writes++;
          const base = {
            enabled: false, subscription_token: null, last_sent_at: null,
            created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
            cheap_pint_qualified: false, cheap_pint_enabled: false,
            cheap_pint_declined: false, cheap_pint_sent_at: null,
          };
          let next: Row | null = state.row;
          if (operation === "upsert") {
            next = { ...base, ...state.row, ...patch };
          } else if (state.row && filters.every(([key, value]) => state.row?.[key] === value)) {
            next = { ...state.row, ...patch };
          } else {
            // A conditional update that matched no row changes nothing and returns none.
            return resolve({ data: null, error: null });
          }
          // Migration 0111: a held token needs a preference that holds it, and none means no token.
          const held = next?.enabled === true || next?.cheap_pint_enabled === true;
          if (next && held !== (next.subscription_token !== null)) {
            return resolve({ data: null, error: { message: "step_out_nudge_prefs_enabled_token_check" } });
          }
          state.row = next;
          return resolve({ data: state.row ? { ...state.row } : null, error: null });
        },
      };
      return query;
    },
  }),
}));
vi.mock("@/lib/profileStore", () => ({
  profileStore: () => ({ getByUserId: async () => ({ id: "11111111-1111-4111-8111-111111111111" }) }),
}));
vi.mock("@/lib/contributionIdentity.server", () => ({
  resolveContributionIdentity: async () => ({
    ok: true, accountId: "account-ken", actor: "profile:11111111-1111-4111-8111-111111111111", handle: "ken",
  }),
}));
vi.mock("@/lib/pintDrops", () => ({ isLimited: async () => false }));

import { GET, POST } from "@/app/api/cheap-pint-ping/route";
import { qualifyCheapPintForAccountId } from "@/lib/cheapPintPingQualify.server";
import { stepOutNudgeStore } from "@/lib/stepOutNudgeStore";
const ACTOR = "profile:11111111-1111-4111-8111-111111111111";
const URL = "http://localhost/api/cheap-pint-ping";
const SENT = "2026-09-08T16:00:00.000Z";
function post(action: string) {
  return POST(new Request(URL, { method: "POST", body: JSON.stringify({ action }) }));
}
function pauseQualificationRead() {
  let reached!: () => void;
  let resume!: () => void;
  const read = new Promise<void>((resolve) => { reached = resolve; });
  const release = new Promise<void>((resolve) => { resume = resolve; });
  state.pauseRead = async () => { reached(); await release; };
  return { read, resume };
}
beforeEach(() => {
  state.row = {
    owner_actor: ACTOR, enabled: false, subscription_token: "webpush:original",
    last_sent_at: "2026-08-01T12:00:00.000Z", created_at: "2026-08-01T11:00:00.000Z",
    updated_at: "2026-08-01T12:00:00.000Z", cheap_pint_qualified: true,
    cheap_pint_enabled: true, cheap_pint_declined: false, cheap_pint_sent_at: null,
  };
  state.pauseRead = null;
  state.writes = 0;
});

describe("cheap-pint qualification races", () => {
  it("preserves a decline committed while account qualification holds an old read", async () => {
    const gate = pauseQualificationRead();
    const qualification = qualifyCheapPintForAccountId("account-ken");
    await gate.read;
    const declined = await post("decline");
    expect(declined.status).toBe(200);
    expect(await declined.json()).toMatchObject({ declined: true, enabled: false, canPrompt: false });
    gate.resume();
    await qualification;
    expect(state.row).toMatchObject({ cheap_pint_declined: true, cheap_pint_enabled: false, subscription_token: null });
    expect(await (await GET(new Request(URL))).json()).toMatchObject({ declined: true, enabled: false, canPrompt: false });
  });
  it("preserves a send stamp committed while account qualification holds an old read", async () => {
    const gate = pauseQualificationRead();
    const qualification = qualifyCheapPintForAccountId("account-ken");
    await gate.read;
    await stepOutNudgeStore().markCheapPintSent(ACTOR, SENT);
    gate.resume();
    await qualification;
    expect(state.row?.cheap_pint_sent_at).toBe(SENT);
    expect(await (await GET(new Request(URL))).json()).toMatchObject({ sentAt: SENT, canPrompt: false, canSend: false });
  });
  it("does not overwrite a decline row created after qualification read no row", async () => {
    state.row = null;
    const gate = pauseQualificationRead();
    const qualification = qualifyCheapPintForAccountId("account-ken");
    await gate.read;
    expect((await post("decline")).status).toBe(200);
    const createdAt = (await stepOutNudgeStore().get(ACTOR))!.createdAt;
    gate.resume();
    await qualification;
    expect(state.row).toMatchObject({ cheap_pint_declined: true, cheap_pint_enabled: false, subscription_token: null, created_at: createdAt });
  });
});

async function interleaveDuringRead<T>(operation: () => Promise<T>, interleave: () => Promise<unknown>) {
  const gate = pauseQualificationRead();
  const pending = operation();
  await Promise.race([gate.read, pending]);
  state.pauseRead = null;
  await interleave();
  gate.resume();
  return pending;
}

describe("sibling preference writes do not replay an old read", () => {
  it("keeps a decline committed while the Step Out toggle holds an old read", async () => {
    await interleaveDuringRead(
      () => stepOutNudgeStore().put(ACTOR, { enabled: false }),
      () => post("decline"),
    );
    expect(state.row).toMatchObject({ enabled: false, cheap_pint_declined: true, cheap_pint_enabled: false, subscription_token: null });
    expect(await (await GET(new Request(URL))).json()).toMatchObject({ declined: true, enabled: false, canPrompt: false });
  });
  it("keeps Step Out and cheap-pint send stamps committed during an opt-in", async () => {
    state.row!.enabled = true;
    await interleaveDuringRead(
      () => stepOutNudgeStore().optInCheapPint(ACTOR, "webpush:fresh"),
      async () => {
        await stepOutNudgeStore().markSent(ACTOR, SENT);
        await stepOutNudgeStore().markCheapPintSent(ACTOR, SENT);
      },
    );
    expect(state.row).toMatchObject({
      enabled: true, subscription_token: "webpush:fresh", last_sent_at: SENT,
      cheap_pint_enabled: true, cheap_pint_sent_at: SENT,
    });
  });
});

describe("shared token cleanup is decided in the statement", () => {
  it("clears the token when Step Out is withdrawn and the cheap-pint ping is off", async () => {
    Object.assign(state.row!, { enabled: true, cheap_pint_enabled: false });
    await stepOutNudgeStore().withdraw(ACTOR);
    expect(state.row).toMatchObject({ enabled: false, cheap_pint_enabled: false, subscription_token: null });
  });
});
