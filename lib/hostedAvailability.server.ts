import "server-only";
import { isSupabaseConfigured, requiresSupabaseStore } from "@/lib/supabase";

export function canRunHostedOutings() {
  return !process.env.VERCEL && !process.env.VERCEL_ENV && !isSupabaseConfigured() && !requiresSupabaseStore()
    && (process.env.NODE_ENV === "development" || process.env.PUBMAX_E2E_KEYLESS === "1");
}
