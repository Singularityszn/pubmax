import "server-only";

import { planCrewUserIds } from "@/lib/planCrewIdentity";
import type { PlanLiveLocationPerson, PlanLiveLocationView } from "@/lib/planLiveLocation";
import { planStateResult } from "@/lib/planStore";
import type { PubPalSpecies } from "@/lib/pubPal";
import { listCrewVisiblePalsResult } from "@/lib/pubPalStore";
import { isSupabaseConfigured, requireSupabaseAdmin } from "@/lib/supabase";

/** What the answer shows beside the positions. None of it is a position. */
export type LiveLocationSetting = { title: string | null; looks: ReadonlyMap<string, PubPalSpecies> };

/** A slow extra must not hold a position back for longer than this. */
const EXTRAS_DEADLINE_MS = 2_000;

async function planTitle(planId: string): Promise<string | null> {
  if (!isSupabaseConfigured()) {
    const state = await planStateResult(planId);
    return state.ok ? state.plan?.plan.title ?? null : null;
  }
  const { data } = await requireSupabaseAdmin().from("plans").select("title").eq("id", planId).maybeSingle();
  return data?.title ?? null;
}

/** The Pal look of each seat whose owner shows their Pal to friends on their plans. */
async function palLooks(planId: string): Promise<Map<string, PubPalSpecies>> {
  const seats = await planCrewUserIds(planId);
  if (!seats.ok) return new Map();
  const listed = await listCrewVisiblePalsResult(seats.value.map((seat) => seat.userId));
  if (!listed.ok) return new Map();
  const byOwner = new Map(listed.value.map((pal) => [pal.ownerId, pal.appearance.species]));
  return new Map(seats.value.flatMap((seat) => {
    const look = byOwner.get(seat.userId);
    return look ? [[seat.memberId, look] as const] : [];
  }));
}

function inTime<T>(work: Promise<T>, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const late = new Promise<T>((resolve) => { timer = setTimeout(() => resolve(fallback), EXTRAS_DEADLINE_MS); });
  return Promise.race([work.catch(() => fallback), late]).finally(() => clearTimeout(timer));
}

/**
 * Read before the positions, never after: a person who stops while a slow Pal
 * read runs must be gone from the answer. A failed read costs only the extra.
 */
export async function readLiveLocationSetting(planId: string): Promise<LiveLocationSetting> {
  const [title, looks] = await Promise.all([inTime(planTitle(planId), null), inTime(palLooks(planId), new Map())]);
  return { title, looks };
}

/** Joins the two in memory. No Pal id or name and no account id leaves here. */
export function withLiveLocationSetting(view: PlanLiveLocationView, { title, looks }: LiveLocationSetting): PlanLiveLocationView {
  const people = view.people.map((person): PlanLiveLocationPerson => {
    const pal = looks.get(person.memberId);
    return pal ? { ...person, pal } : person;
  });
  return { ...view, people, ...(title ? { title } : {}) };
}
