// Pub visits and rewards store - dual backend (process-memory + Supabase,
// migration 0327). Browser roles hold no grant, so every read and write comes
// through a route. `use_pub_visit_code` is the only writer of a visit or a
// spent point.
//
// Every method THROWS on a hard failure, so a fault never reads as a guest
// with no visits or a pub with no rewards.

import "server-only";

import { randomInt, randomUUID } from "crypto";

import type { businessWindow } from "@/lib/businessSummary";
import { londonDayKey } from "@/lib/londonHour";
import {
  isPubRewardKind,
  PUB_CODE_ALPHABET,
  PUB_CODE_LENGTH,
  PUB_CODE_MINUTES,
  PUB_REWARD_MAX_LIVE,
  type PubCodeResult,
  type PubReward,
  type PubRewardKind,
} from "@/lib/pubRewards";
import { admin, createDualBackendStore, isUniqueViolation, whereVenueIdIn } from "@/lib/storeBackend";
import { storedVenueIds } from "@/lib/venueAliases";

/** One line of the account export: a confirmed visit, or a reward the guest was given. */
export type PubVisitRecord = { venueId: string; at: string; gave: PubRewardKind | null };
type IssuedCode = { code: string; expiresAt: string };

export type PubRewardsStore = {
  visitTotals(venueId: string, window: VisitWindow): Promise<{ current: number; previous: number; returning: number | "unavailable" }>;
  listRewards(venueId: string): Promise<PubReward[]>;
  /** Null when the pub already offers this or has a full list. */
  addReward(venueId: string, kind: PubRewardKind, visits: number): Promise<PubReward | null>;
  endReward(venueId: string, id: string): Promise<boolean>;
  /** Points an account holds at one pub. */
  balance(userId: string, venueId: string): Promise<number>;
  /** A new code. It replaces the account's last one at this pub. */
  issueCode(userId: string, venueId: string, rewardId: string | null, now?: number): Promise<IssuedCode>;
  codeWaiting(userId: string, venueId: string, now?: number): Promise<boolean>;
  /** The pub a code was made for, or null. `useCode` decides whether it still works. */
  codeVenue(code: string): Promise<string | null>;
  /** Null when the code is not good at this pub. The same `attempt` again reads its first answer and spends nothing. */
  useCode(code: string, venueId: string, attempt: string, now?: number): Promise<PubCodeResult | null>;
  listForAccount(userId: string): Promise<PubVisitRecord[]>;
};

function newCode(): string {
  return Array.from({ length: PUB_CODE_LENGTH }, () => PUB_CODE_ALPHABET[randomInt(PUB_CODE_ALPHABET.length)]).join("");
}

const byVisits = (a: PubReward, b: PubReward) => a.visits - b.visits;

// ── Memory ───────────────────────────────────────────────────────────────────
type HeldReward = PubReward & { venueId: string; ended: boolean };
type HeldCode = { userId: string; venueId: string; code: string; rewardId: string | null; expiresAt: number; attempt?: string; answer?: PubCodeResult };
const held = {
  rewards: [] as HeldReward[],
  visits: [] as { userId: string; venueId: string; day: string }[],
  uses: [] as { userId: string; venueId: string; visits: number; kind: PubRewardKind; at: string }[],
  codes: [] as HeldCode[],
};

type VisitWindow = ReturnType<typeof businessWindow>;

/** One guest can visit on many days. Only the size of the intersection leaves the store. */
function returningGuests({ from, middle, until }: VisitWindow["completed"]) {
  const previous = new Set<string>();
  const current = new Set<string>();
  return {
    add(id: string, day: string) {
      if (day >= from && day < until) (day < middle ? previous : current).add(id);
    },
    read() {
      let returning = 0;
      for (const id of current) if (previous.has(id)) returning++;
      return returning;
    },
  };
}

const memoryStore: PubRewardsStore = {
  async visitTotals(venueId, window) {
    const ids = await storedVenueIds(venueId);
    const guests = returningGuests(window.completed);
    const totals = { current: 0, previous: 0 };
    for (const { venueId: pub, day, userId } of held.visits) {
      if (!ids.includes(pub)) continue;
      if (day >= window.previous && day <= window.today) totals[day < window.current ? "previous" : "current"]++;
      guests.add(userId, day);
    }
    return { ...totals, returning: guests.read() };
  },
  async listRewards(venueId) {
    const ids = await storedVenueIds(venueId);
    return held.rewards.filter((row) => ids.includes(row.venueId) && !row.ended)
      .map(({ id, kind, visits }) => ({ id, kind, visits })).sort(byVisits);
  },
  async addReward(venueId, kind, visits) {
    const live = await memoryStore.listRewards(venueId);
    if (live.length >= PUB_REWARD_MAX_LIVE || live.some((row) => row.kind === kind)) return null;
    const reward = { id: randomUUID(), kind, visits };
    held.rewards.push({ ...reward, venueId, ended: false });
    return reward;
  },
  async endReward(venueId, id) {
    const ids = await storedVenueIds(venueId);
    const reward = held.rewards.find((row) => row.id === id && ids.includes(row.venueId) && !row.ended);
    if (reward) reward.ended = true;
    return reward !== undefined;
  },
  async balance(userId, venueId) {
    const ids = await storedVenueIds(venueId);
    const mine = (row: { userId: string; venueId: string }) => row.userId === userId && ids.includes(row.venueId);
    return held.visits.filter(mine).length - held.uses.filter(mine).reduce((total, row) => total + row.visits, 0);
  },
  async issueCode(userId, venueId, rewardId, now = Date.now()) {
    const expiresAt = now + PUB_CODE_MINUTES * 60_000;
    const code = newCode();
    held.codes = held.codes.filter((row) => row.userId !== userId || row.venueId !== venueId);
    held.codes.push({ userId, venueId, code, rewardId, expiresAt });
    return { code, expiresAt: new Date(expiresAt).toISOString() };
  },
  async codeWaiting(userId, venueId, now = Date.now()) {
    return held.codes.some((row) => row.userId === userId && row.venueId === venueId && !row.attempt && row.expiresAt > now);
  },
  async codeVenue(code) {
    return held.codes.find((row) => row.code === code)?.venueId ?? null;
  },
  async useCode(code, venueId, attempt, now = Date.now()) {
    const ids = await storedVenueIds(venueId);
    const shown = held.codes.find((row) => row.code === code && ids.includes(row.venueId));
    if (shown?.attempt === attempt) return shown.answer ?? null;
    if (!shown || shown.attempt || shown.expiresAt <= now) return null;
    shown.attempt = attempt;
    const day = londonDayKey(now);
    const already = held.visits.some((row) => row.userId === shown.userId && ids.includes(row.venueId) && row.day === day);
    if (!already) held.visits.push({ userId: shown.userId, venueId: shown.venueId, day });
    const visits = await memoryStore.balance(shown.userId, venueId);
    const reward = held.rewards.find((row) => row.id === shown.rewardId && !row.ended);
    if (shown.rewardId === null) shown.answer = { outcome: already ? "already" : "visit", visits, kind: null };
    else if (!reward || visits < reward.visits) shown.answer = { outcome: "no_reward", visits, kind: null };
    else {
      held.uses.push({ userId: shown.userId, venueId: shown.venueId, visits: reward.visits, kind: reward.kind, at: new Date(now).toISOString() });
      shown.answer = { outcome: "reward", visits: visits - reward.visits, kind: reward.kind };
    }
    return shown.answer;
  },
  async listForAccount(userId) {
    return [
      ...held.visits.filter((row) => row.userId === userId).map(({ venueId, day }) => ({ venueId, at: day, gave: null })),
      ...held.uses.filter((row) => row.userId === userId).map(({ venueId, at, kind }) => ({ venueId, at, gave: kind })),
    ];
  },
};

// ── Supabase ─────────────────────────────────────────────────────────────────
function rows<T>({ data, error }: { data: T[] | null; error: { message: string } | null }): T[] {
  if (error) throw new Error(error.message);
  return data ?? [];
}

function toReward(row: { id: string; kind: string; visits: number }): PubReward[] {
  return isPubRewardKind(row.kind) ? [{ id: row.id, kind: row.kind, visits: row.visits }] : [];
}

const PAGE = 1000;

/** Only completed weeks need guest ids. Today's scans cannot shift the rows between pages. */
async function completedReturns(ids: string[], weeks: VisitWindow["completed"]) {
  const guests = returningGuests(weeks);
  let total: number | undefined;
  for (let from = 0; ; ) {
    const result = await whereVenueIdIn(admin().from("pub_visits").select("user_id,visit_day", { count: "exact" }), ids)
      .gte("visit_day", weeks.from).lt("visit_day", weeks.until)
      .order("visit_day").order("user_id").order("venue_id").range(from, from + PAGE - 1);
    const page = rows(result);
    if (result.count == null || (total !== undefined && result.count !== total)) throw new Error("Visit count unavailable or changed");
    total = result.count;
    for (const row of page) guests.add(row.user_id, row.visit_day);
    from += page.length;
    if (from === total) return guests.read();
    if (!page.length || from > total) throw new Error("Incomplete visit report");
  }
}

const durableStore: PubRewardsStore = {
  async visitTotals(venueId, window) {
    const ids = await storedVenueIds(venueId);
    const visits = () => whereVenueIdIn(admin().from("pub_visits").select("visit_day", { count: "exact", head: true }), ids);
    const [current, previous, returning] = await Promise.all([
      visits().gte("visit_day", window.current).lte("visit_day", window.today),
      visits().gte("visit_day", window.previous).lt("visit_day", window.current),
      completedReturns(ids, window.completed).catch(() => "unavailable" as const),
    ]);
    if (current.error || previous.error || current.count == null || previous.count == null) throw new Error("Visit count unavailable");
    return { current: current.count, previous: previous.count, returning };
  },
  async listRewards(venueId) {
    return rows(await whereVenueIdIn(admin().from("pub_rewards").select("id,kind,visits").is("ended_at", null), await storedVenueIds(venueId)))
      .flatMap(toReward).sort(byVisits);
  },
  async addReward(venueId, kind, visits) {
    const live = await durableStore.listRewards(venueId);
    if (live.length >= PUB_REWARD_MAX_LIVE || live.some((row) => row.kind === kind)) return null;
    const { data, error } = await admin().from("pub_rewards").insert({ venue_id: venueId, kind, visits }).select("id,kind,visits").single();
    if (error && isUniqueViolation(error)) return null;
    if (error) throw new Error(error.message);
    return toReward(data)[0] ?? null;
  },
  async endReward(venueId, id) {
    return rows(await whereVenueIdIn(
      admin().from("pub_rewards").update({ ended_at: new Date().toISOString() }).eq("id", id).is("ended_at", null),
      await storedVenueIds(venueId),
    ).select("id")).length > 0;
  },
  async balance(userId, venueId) {
    const ids = await storedVenueIds(venueId);
    const [visits, uses] = await Promise.all([
      whereVenueIdIn(admin().from("pub_visits").select("visit_day", { count: "exact", head: true }).eq("user_id", userId), ids),
      whereVenueIdIn(admin().from("pub_reward_uses").select("visits").eq("user_id", userId), ids),
    ]);
    if (visits.error || visits.count === null) throw new Error(visits.error?.message ?? "visit count missing");
    return visits.count - rows(uses).reduce((total, row) => total + row.visits, 0);
  },
  async issueCode(userId, venueId, rewardId, now = Date.now()) {
    const expiresAt = new Date(now + PUB_CODE_MINUTES * 60_000).toISOString();
    // Another guest can hold the same six characters. Draw again.
    for (let draw = 0; draw < 3; draw += 1) {
      const code = newCode();
      const { error } = await admin().from("pub_visit_codes")
        .upsert(
          { user_id: userId, venue_id: venueId, code, reward_id: rewardId, expires_at: expiresAt, attempt: null, answer: null },
          { onConflict: "user_id,venue_id" },
        );
      if (!error) return { code, expiresAt };
      if (!isUniqueViolation(error)) throw new Error(error.message);
    }
    throw new Error("no free visit code");
  },
  async codeWaiting(userId, venueId, now = Date.now()) {
    return rows(await admin().from("pub_visit_codes").select("code").eq("user_id", userId).eq("venue_id", venueId)
      .is("attempt", null).gt("expires_at", new Date(now).toISOString())).length > 0;
  },
  async codeVenue(code) {
    return rows(await admin().from("pub_visit_codes").select("venue_id").eq("code", code))[0]?.venue_id ?? null;
  },
  async useCode(code, venueId, attempt) {
    const row = rows<{ outcome: string; visits: number; kind: string | null }>(
      await admin().rpc("use_pub_visit_code", { p_code: code, p_venue_ids: await storedVenueIds(venueId), p_attempt: attempt }))[0];
    if (!row) return null;
    const { outcome, visits, kind } = row;
    if (outcome === "reward" && isPubRewardKind(kind)) return { outcome, visits, kind };
    if (outcome === "visit" || outcome === "already" || outcome === "no_reward") return { outcome, visits, kind: null };
    throw new Error("visit code answer could not be read");
  },
  async listForAccount(userId) {
    const records: PubVisitRecord[] = [];
    for (let from = 0; ; from += PAGE) {
      const page = rows(await admin().from("pub_visits").select("venue_id,visit_day").eq("user_id", userId)
        .order("visit_day").order("venue_id").range(from, from + PAGE - 1));
      records.push(...page.map((row) => ({ venueId: row.venue_id, at: row.visit_day, gave: null })));
      if (page.length < PAGE) break;
    }
    const uses = rows(await admin().from("pub_reward_uses").select("venue_id,used_at,pub_rewards(kind)").eq("user_id", userId).order("used_at").limit(PAGE));
    records.push(...uses.map((row) => {
      const kind = (Array.isArray(row.pub_rewards) ? row.pub_rewards[0] : row.pub_rewards)?.kind;
      return { venueId: row.venue_id, at: row.used_at, gave: isPubRewardKind(kind) ? kind : null };
    }));
    return records;
  },
};

export const pubRewardsStore = createDualBackendStore(memoryStore, durableStore);

export function __resetPubRewards(): void {
  held.rewards = [];
  held.visits = [];
  held.uses = [];
  held.codes = [];
}
