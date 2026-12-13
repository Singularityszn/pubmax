import "server-only";
import { getSupabaseAdmin } from "@/lib/supabase";

export type AccountActivityDay = {
  active_day: string;
  first_seen_at: string;
  last_seen_at: string;
  visit_count: number;
  device_type: string;
  shell: string;
  browser_family: string;
};

function activityDevice(userAgent: string) {
  const ua = userAgent.toLowerCase();
  const shell = ua.includes("pubmaxxing-app") ? (ua.includes("android") ? "android" : "ios") : "web";
  const device = /ipad|tablet/.test(ua) || (ua.includes("android") && !ua.includes("mobile")) ? "tablet"
    : /iphone|ipod|android|mobile/.test(ua) ? "phone" : ua ? "desktop" : "unknown";
  const browser = /edg\//.test(ua) ? "edge" : /fxios|firefox/.test(ua) ? "firefox"
    : /crios|chrome|chromium/.test(ua) ? "chrome" : /safari/.test(ua) ? "safari" : "other";
  return { device, shell, browser };
}

export async function recordAccountActivity(userId: string, userAgent: string): Promise<void> {
  const admin = getSupabaseAdmin();
  if (process.env.VERCEL_ENV !== "production" || !admin) return;
  const { device, shell, browser } = activityDevice(userAgent);
  try {
    await admin.rpc("record_account_active_day", {
      p_account_id: userId, p_device_type: device, p_shell: shell, p_browser_family: browser,
    });
  } catch { /* Activity must never affect the account request. */ }
}

export async function accountActivityDays(userId: string): Promise<AccountActivityDay[]> {
  const admin = getSupabaseAdmin();
  if (!admin) return [];
  const { data, error } = await admin.from("account_active_days")
    .select("active_day,first_seen_at,last_seen_at,visit_count,device_type,shell,browser_family")
    .eq("account_id", userId).order("active_day", { ascending: false });
  if (error) {
    if (error.code === "42P01" || error.code === "PGRST205") return [];
    throw error;
  }
  return (data ?? []) as AccountActivityDay[];
}

export type AccountActivityMetrics = {
  started: string | null; today: string; daily: number | null; weekly: number | null; monthly: number | null;
  returning: number | null; new_accounts: number; signed_in_accounts: number;
  device_types: Record<string, number>; shells: Record<string, number>; browsers: Record<string, number>;
};

export async function accountActivityMetrics(): Promise<AccountActivityMetrics | null> {
  const admin = getSupabaseAdmin();
  if (!admin) return null;
  try {
    const { data, error } = await admin.rpc("account_activity_metrics");
    return error ? null : data as unknown as AccountActivityMetrics;
  } catch { return null; }
}
