import "server-only";
import { isSupabaseConfigured, requiresSupabaseStore } from "@/lib/supabase";

export function canRunHostedOutings() {
  if (isSupabaseConfigured()) return process.env.PUBMAX_HOSTED_OUTINGS === "1";
  return !process.env.VERCEL && !process.env.VERCEL_ENV && !requiresSupabaseStore()
    && (process.env.NODE_ENV === "development" || process.env.PUBMAX_E2E_KEYLESS === "1");
}
