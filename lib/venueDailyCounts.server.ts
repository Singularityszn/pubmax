import "server-only";

import { log } from "@/lib/log";
import { getSupabaseAdmin } from "@/lib/supabase";
import { isVenueSignal } from "@/lib/venueSignals";
import { resolveWritableVenueId } from "@/lib/venueWriteTarget.server";

const VENUE_ID_MAX = 120;

/**
 * Add one to a pub's daily total from an untrusted `{ venueId, signal }`.
 * Only the pub, the London day and the signal are stored. Previews share the
 * production database, so only production counts.
 */
export async function recordVenueCount(input: unknown): Promise<void> {
  if (process.env.VERCEL_ENV !== "production" || !input || typeof input !== "object") return;
  const { venueId, signal } = input as { venueId?: unknown; signal?: unknown };
  if (typeof venueId !== "string" || !venueId || venueId.length > VENUE_ID_MAX || !isVenueSignal(signal)) return;
  const admin = getSupabaseAdmin();
  if (!admin) return;
  const target = await resolveWritableVenueId(venueId);
  if (!target.ok) return;
  const { error } = await admin.rpc("record_venue_daily_count", { p_venue_id: target.venueId, p_signal: signal });
  if (error) log("error", "venue_counts.record_failed", { code: error.code });
}
