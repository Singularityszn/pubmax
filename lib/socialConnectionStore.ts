import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";


import {
  type SocialAccountKind,
  type SocialOAuthProvider,
  type SocialProvider,
  type StoredSocialConnection,
} from "@/lib/socialConnections";
import { requireSupabaseAdmin } from "@/lib/supabase";
import { selectStore } from "@/lib/storeBackend";

type SocialTable = Database["public"]["Tables"]["external_social_accounts"];
type DiscoveryDatabase = Database & { public: { Tables: { external_social_accounts: {
  Row: SocialTable["Row"] & { discoverable: boolean };
  Insert: SocialTable["Insert"] & { discoverable?: boolean };
  Update: SocialTable["Update"] & { discoverable?: boolean };
} } } };

// Migration 0314 is authored but cannot be applied or used to regenerate the
// catalog without approval. Limit the forward schema boundary to this table.
function discoveryTable() {
  const client = requireSupabaseAdmin() as unknown as SupabaseClient<DiscoveryDatabase>;
  return client.from("external_social_accounts");
}


export type OAuthConnectionInput = {
  provider: SocialOAuthProvider;
  accountKind: SocialAccountKind;
  providerAccountId: string;
  username?: string;
  profileUrl?: string;
  scopes: string[];
  accessTokenCiphertext: string;
  refreshTokenCiphertext?: string;
  tokenExpiresAt?: string;
};

type ManualConnectionInput = {
  provider: SocialProvider;
  username: string;
  profileUrl: string;
};

export type SocialConnectionStore = {
  list(ownerId: string): Promise<StoredSocialConnection[]>;
  saveManual(ownerId: string, input: ManualConnectionInput): Promise<StoredSocialConnection>;
  saveOAuth(ownerId: string, input: OAuthConnectionInput): Promise<StoredSocialConnection>;
  setDiscoverable(ownerId: string, provider: SocialProvider, discoverable: boolean, username: string): Promise<void>;
  findDiscoverableOwners(username: string): Promise<string[]>;
  disconnect(ownerId: string, provider: SocialProvider): Promise<void>;
};

const memoryRows = new Map<string, StoredSocialConnection>();
const memoryKey = (ownerId: string, provider: SocialProvider) => `${ownerId}:${provider}`;

function fromRow(row: Record<string, unknown>): StoredSocialConnection {
  return {
    id: String(row.id),
    ownerId: String(row.owner_id),
    discoverable: row.discoverable === true,
    provider: String(row.provider) as SocialProvider,
    mode: String(row.mode) as "oauth" | "manual",
    accountKind: String(row.account_kind) as SocialAccountKind,
    ...(row.provider_account_id ? { providerAccountId: String(row.provider_account_id) } : {}),
    ...(row.username ? { username: String(row.username) } : {}),
    ...(row.profile_url ? { profileUrl: String(row.profile_url) } : {}),
    scopes: Array.isArray(row.scopes) ? row.scopes.map(String) : [],
    ...(row.access_token_ciphertext ? { accessTokenCiphertext: String(row.access_token_ciphertext) } : {}),
    ...(row.refresh_token_ciphertext ? { refreshTokenCiphertext: String(row.refresh_token_ciphertext) } : {}),
    ...(row.token_expires_at ? { tokenExpiresAt: String(row.token_expires_at) } : {}),
    refreshStatus: row.refresh_status === "current" || row.refresh_status === "refresh_due" || row.refresh_status === "refresh_failed"
      ? row.refresh_status
      : "not_applicable",
    consentVersion: typeof row.consent_version === "string" ? row.consent_version : "legacy-v1",
    ...(row.fetched_at ? { fetchedAt: String(row.fetched_at) } : {}),
    upstreamRevocationState:
      row.upstream_revocation_state === "active" ||
      row.upstream_revocation_state === "unknown" ||
      row.upstream_revocation_state === "pending" ||
      row.upstream_revocation_state === "revoked" ||
      row.upstream_revocation_state === "failed"
        ? row.upstream_revocation_state
        : "not_applicable",
    connectedAt: String(row.connected_at),
    updatedAt: String(row.updated_at),
  };
}

const memorySocialConnectionStore: SocialConnectionStore = {
  async list(ownerId) {
    return [...memoryRows.values()].filter((row) => row.ownerId === ownerId);
  },
  async saveManual(ownerId, input) {
    const now = new Date().toISOString();
    const key = memoryKey(ownerId, input.provider);
    const row: StoredSocialConnection = {
      id: memoryRows.get(key)?.id ?? `mem-social-${key}`,
      ownerId,
      provider: input.provider,
      mode: "manual",
      discoverable: memoryRows.get(key)?.username === input.username && memoryRows.get(key)?.discoverable === true,
      accountKind: "personal",
      username: input.username,
      profileUrl: input.profileUrl,
      scopes: [],
      refreshStatus: "not_applicable",
      consentVersion: "manual-link-v1",
      upstreamRevocationState: "not_applicable",
      connectedAt: memoryRows.get(key)?.connectedAt ?? now,
      updatedAt: now,
    };
    memoryRows.set(key, row);
    return row;
  },
  async saveOAuth(ownerId, input) {
    const now = new Date().toISOString();
    const key = memoryKey(ownerId, input.provider);
    const row: StoredSocialConnection = {
      id: memoryRows.get(key)?.id ?? `mem-social-${key}`,
      ownerId,
      mode: "oauth",
      discoverable: memoryRows.get(key)?.username === input.username && memoryRows.get(key)?.discoverable === true,
      connectedAt: memoryRows.get(key)?.connectedAt ?? now,
      updatedAt: now,
      refreshStatus: input.refreshTokenCiphertext ? "current" : "refresh_due",
      consentVersion: "oauth-identity-v1",
      fetchedAt: now,
      upstreamRevocationState: "active",
      ...input,
    };
    memoryRows.set(key, row);
    return row;
  },
  async setDiscoverable(ownerId, provider, discoverable, username) {
    const key = memoryKey(ownerId, provider);
    const row = memoryRows.get(key);
    if (!row || row.username !== username) throw new Error("Link unavailable.");
    memoryRows.set(key, { ...row, discoverable, updatedAt: new Date().toISOString() });
  },
  async findDiscoverableOwners(username) {
    return [...new Set([...memoryRows.values()]
      .filter((row) => row.discoverable === true && row.provider !== "website" && row.username?.toLowerCase() === username)
      .map((row) => row.ownerId))].slice(0, 12);
  },
  async disconnect(ownerId, provider) {
    memoryRows.delete(memoryKey(ownerId, provider));
  },
};

const supabaseSocialConnectionStore: SocialConnectionStore = {
  async list(ownerId) {
    const { data, error } = await requireSupabaseAdmin()
      .from("external_social_accounts")
      .select("*")
      .eq("owner_id", ownerId)
      .order("provider");
    if (error) throw new Error(error.message);
    return (data ?? []).map((row) => fromRow(row as Record<string, unknown>));
  },
  async saveManual(ownerId, input) {
    const now = new Date().toISOString();
    const { data, error } = await requireSupabaseAdmin()
      .from("external_social_accounts")
      .upsert({
        owner_id: ownerId,
        provider: input.provider,
        mode: "manual",
        // A typed-in link is always the person's own personal account. There is
        // no handshake to tell us otherwise, so we never claim otherwise.
        account_kind: "personal",
        provider_account_id: null,
        username: input.username,
        profile_url: input.profileUrl,
        scopes: [],
        access_token_ciphertext: null,
        refresh_token_ciphertext: null,
        token_expires_at: null,
        refresh_status: "not_applicable",
        consent_version: "manual-link-v1",
        fetched_at: null,
        upstream_revocation_state: "not_applicable",
        updated_at: now,
      }, { onConflict: "owner_id,provider" })
      .select("*")
      .single();
    if (error) throw new Error(error.message);
    return fromRow(data as Record<string, unknown>);
  },
  async saveOAuth(ownerId, input) {
    const now = new Date().toISOString();
    const { data, error } = await requireSupabaseAdmin()
      .from("external_social_accounts")
      .upsert({
        owner_id: ownerId,
        provider: input.provider,
        mode: "oauth",
        account_kind: input.accountKind,
        provider_account_id: input.providerAccountId,
        username: input.username ?? null,
        profile_url: input.profileUrl ?? null,
        scopes: input.scopes,
        access_token_ciphertext: input.accessTokenCiphertext,
        refresh_token_ciphertext: input.refreshTokenCiphertext ?? null,
        token_expires_at: input.tokenExpiresAt ?? null,
        refresh_status: input.refreshTokenCiphertext ? "current" : "refresh_due",
        consent_version: "oauth-identity-v1",
        fetched_at: now,
        upstream_revocation_state: "active",
        updated_at: now,
      }, { onConflict: "owner_id,provider" })
      .select("*")
      .single();
    if (error) throw new Error(error.message);
    return fromRow(data as Record<string, unknown>);
  },
  async setDiscoverable(ownerId, provider, discoverable, username) {
    const patch = { discoverable, updated_at: new Date().toISOString() };
    const { data, error } = await discoveryTable()
      .update(patch).eq("owner_id", ownerId).eq("provider", provider).eq("username", username).select("id").single();
    if (error || !data) throw new Error("Link unavailable.");
  },
  async findDiscoverableOwners(username) {
    const { data, error } = await discoveryTable()
      .select("owner_id").eq("discoverable", true).neq("provider", "website")
      .ilike("username", username.replace(/[\\%_]/g, "\\$&")).limit(12);
    if (error) {
      if ((error.code === "42703" || error.code === "PGRST204") && error.message.includes("discoverable")) return [];
      throw new Error(error.message);
    }
    return [...new Set((data ?? []).map((row) => row.owner_id))];
  },
  async disconnect(ownerId, provider) {
    const { error } = await requireSupabaseAdmin()
      .from("external_social_accounts")
      .delete()
      .eq("owner_id", ownerId)
      .eq("provider", provider);
    if (error) throw new Error(error.message);
  },
};

export function socialConnectionStore(): SocialConnectionStore {
  return selectStore(memorySocialConnectionStore, supabaseSocialConnectionStore);
}

export function __resetMemorySocialConnections(): void {
  memoryRows.clear();
}
