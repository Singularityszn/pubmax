import { randomBytes } from "node:crypto";
import { createClient, type Session, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../../types/database";
import type { Page } from "@playwright/test";

type PerfAccount = {
  userId: string;
  email: string;
  password: string;
  url: string;
  publicKey: string;
  admin: SupabaseClient<Database>;
  session?: Session;
};

const accounts = new Map<Page, PerfAccount>();
const clientOptions = { auth: { persistSession: false, autoRefreshToken: false } };

async function createPerfAccount(claimHandle = true): Promise<PerfAccount> {
  const url = process.env.PW_DISPOSABLE_SUPABASE_URL;
  const publicKey = process.env.PW_DISPOSABLE_PUBLISHABLE_KEY;
  const serviceKey = process.env.PW_DISPOSABLE_SERVICE_ROLE_KEY;
  if (process.env.PW_DISPOSABLE_PLAN_AUTH !== "1" || !url || !publicKey || !serviceKey) {
    throw new Error("Signed-in performance measurements require the disposable local Auth runner.");
  }
  const target = new URL(url);
  if (target.protocol !== "http:" || target.hostname !== "127.0.0.1" || target.pathname !== "/" || target.search || target.hash || target.username || target.password) {
    throw new Error("Performance Auth must use a disposable loopback Supabase instance.");
  }
  const admin = createClient<Database>(url, serviceKey, clientOptions);
  const nonce = randomBytes(12).toString("hex");
  const email = `perf-${nonce}@example.test`;
  const password = randomBytes(32).toString("base64url");
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (created.error || !created.data.user) throw new Error("Disposable performance account creation failed.");
  const userId = created.data.user.id;
  try {
    if (!claimHandle) return { userId, email, password, url, publicKey, admin };
    const claim = await admin.rpc("claim_pubmaxx_handle", { p_user_id: userId, p_handle: `perf_${nonce}` });
    const row = Array.isArray(claim.data) ? claim.data[0] : claim.data;
    if (claim.error || !row || typeof row !== "object" || Array.isArray(row) || row.ok !== true) {
      throw new Error("Disposable performance handle claim failed.");
    }
    return { userId, email, password, url, publicKey, admin };
  } catch (error) {
    await admin.auth.admin.deleteUser(userId);
    throw error;
  }
}

export async function signInPerfAccount(page: Page, options: { claimHandle?: boolean } = {}): Promise<PerfAccount> {
  let account = accounts.get(page);
  if (!account) {
    account = await createPerfAccount(options.claimHandle !== false);
    accounts.set(page, account);
  }
  let refreshed = false;
  if (!account.session || (account.session.expires_at ?? 0) <= Date.now() / 1000 + 60) {
    const client = createClient(account.url, account.publicKey, clientOptions);
    const result = await client.auth.signInWithPassword({ email: account.email, password: account.password });
    if (result.error || !result.data.session) throw new Error("Disposable performance sign-in failed.");
    account.session = result.data.session;
    refreshed = true;
  }
  const session = account.session;
  const storageKey = `sb-${new URL(account.url).hostname.split(".")[0]}-auth-token`;
  const cookies = await page.context().cookies();
  const hasCookies = ["pubmax_session_resume", "pubmax_session_read"].every((name) => cookies.some((cookie) => cookie.name === name));
  const storedUser = await page.evaluate((key) => {
    try { return JSON.parse(localStorage.getItem(key) ?? "null")?.user?.id; } catch { return null; }
  }, storageKey).catch(() => null);
  if (!refreshed && hasCookies && storedUser === account.userId) return account;
  await page.goto("/");
  const app = new URL(page.url());
  if (app.protocol !== "http:" || !["localhost", "127.0.0.1"].includes(app.hostname)) {
    throw new Error("Performance Auth requires a loopback app server.");
  }
  const persisted = await page.evaluate(async ({ accessToken, refreshToken }) => {
    const response = await fetch("/api/auth/session", {
      method: "POST",
      headers: { authorization: `Bearer ${accessToken}`, "content-type": "application/json" },
      body: JSON.stringify({ action: "persist", refreshToken }),
    });
    const body: unknown = await response.json().catch(() => null);
    const code = body && typeof body === "object" && "code" in body && typeof body.code === "string" ? body.code : "unknown";
    return { ok: response.ok, status: response.status, code };
  }, { accessToken: session.access_token, refreshToken: session.refresh_token }).catch(() => {
    throw new Error("Disposable performance session request failed.");
  });
  if (!persisted.ok) {
    throw new Error(`Disposable performance session persistence failed (${persisted.status}, ${persisted.code}).`);
  }
  await page.evaluate(({ storageKey, session }) => localStorage.setItem(storageKey, JSON.stringify(session)), { storageKey, session });
  return account;
}

export async function cleanupPerfAccount(page: Page): Promise<void> {
  const account = accounts.get(page);
  if (!account) return;
  const social = await account.admin.from("private_social_accounts").delete().eq("supabase_user_id", account.userId);
  if (social.error) throw new Error("Disposable Social account cleanup failed.");
  const profile = await account.admin.from("profiles").delete().eq("user_id", account.userId);
  if (profile.error) throw new Error("Disposable performance profile cleanup failed.");
  const result = await account.admin.auth.admin.deleteUser(account.userId);
  if (result.error) throw new Error("Disposable performance account cleanup failed.");
  accounts.delete(page);
}

export async function cleanupPerfAccounts(): Promise<void> {
  for (const page of accounts.keys()) await cleanupPerfAccount(page);
}
