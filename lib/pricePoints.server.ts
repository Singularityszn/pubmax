import "server-only";

import { withdrawnHandles } from "@/lib/accountPublicAccess.server";
import { log } from "@/lib/log";
import { profileStore } from "@/lib/profileStore";
import { getSupabaseAdmin } from "@/lib/supabase";

export type PriceAward = { logged: number; checked: number };

function missingMigration(code: string): boolean {
  return code === "PGRST202" || code === "42883";
}

export async function readPriceAwards(profileId: string): Promise<ReadonlyMap<string, PriceAward> | null> {
  const client = getSupabaseAdmin();
  if (!client) return null;
  const awards = new Map<string, PriceAward>();
  let after: string | undefined;
  for (;;) {
    const { data, error } = await client.rpc("read_price_points", {
      p_profile_id: profileId,
      ...(after ? { p_after_drop_id: after } : {}),
    });
    if (error) {
      if (missingMigration(error.code)) return null;
      throw new Error(error.message);
    }
    if (!data.length) return awards;
    for (const { drop_id, logged, checked } of data) awards.set(drop_id, { logged, checked });
    const next = data.at(-1)!.drop_id;
    if (after && next <= after) throw new Error("Price award read did not advance");
    after = next;
  }
}

export async function readEarnedPricePoints(
  dropId: string,
  owner: { profileId: string } | { userId: string },
): Promise<number> {
  try {
    const client = getSupabaseAdmin();
    if (!client) return 0;
    const profileId = "profileId" in owner ? owner.profileId : (await profileStore().getByUserId(owner.userId))?.id;
    if (!profileId) return 0;
    const { data, error } = await client.rpc("price_points_earned", {
      p_drop_id: dropId,
      p_profile_id: profileId,
    });
    if (error && !missingMigration(error.code)) throw new Error(error.message);
    return data ?? 0;
  } catch (error) {
    log("warn", "price_points.award_read_failed", { error: String(error) });
    return 0;
  }
}

export type PriceHero = { handle: string; points: number };

export async function readWeeklyPriceHeroes(): Promise<PriceHero[] | null> {
  const client = getSupabaseAdmin();
  if (!client) return null;
  try {
    const { data, error } = await client.rpc("weekly_price_heroes");
    if (error) {
      if (missingMigration(error.code)) return null;
      throw new Error(error.message);
    }
    const withdrawn = await withdrawnHandles(data.map(({ handle }) => handle));
    return data.filter(({ handle }) => !withdrawn.has(handle));
  } catch (error) {
    log("warn", "price_points.weekly_read_failed", { error: String(error) });
    return null;
  }
}
