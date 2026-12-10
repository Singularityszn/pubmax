import "server-only";

import type { PostgrestQueryBuilder } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { selectStore } from "@/lib/storeBackend";
import { requireSupabaseAdmin } from "@/lib/supabase";

type PreferenceStore = {
  get(accountId: string): Promise<boolean>;
  set(accountId: string, enabled: boolean): Promise<void>;
};
const choices = new Map<string, boolean>();
const memory: PreferenceStore = {
  async get(id) { return choices.get(id) === true; },
  async set(id, enabled) { choices.set(id, enabled); },
};
// Migration 0315 is authored but not applied. Keep its one pending column explicit.
type AccountTable = Database["public"]["Tables"]["private_social_accounts"];
type PendingAccountTable = Omit<AccountTable, "Row" | "Insert" | "Update"> & {
  Row: AccountTable["Row"] & { open_to_new_people: boolean };
  Insert: AccountTable["Insert"] & { open_to_new_people?: boolean };
  Update: AccountTable["Update"] & { open_to_new_people?: boolean };
};
function accountTable() {
  return requireSupabaseAdmin().from("private_social_accounts") as PostgrestQueryBuilder<
    { PostgrestVersion: "12" }, Database["public"], PendingAccountTable, "private_social_accounts"
  >;
}

const durable: PreferenceStore = {
  async get(id) {
    const { data, error } = await accountTable()
      .select("open_to_new_people").eq("id", id).eq("ownership_state", "active").single();
    const row: unknown = data;
    if (error || !row || typeof row !== "object" || !("open_to_new_people" in row) ||
      typeof row.open_to_new_people !== "boolean") throw new Error("Preference unavailable");
    return row.open_to_new_people;
  },
  async set(id, enabled) {
    const { data, error } = await accountTable()
      .update({ open_to_new_people: enabled }).eq("id", id).eq("ownership_state", "active")
      .select("id").single();
    if (error || data?.id !== id) throw new Error("Preference unavailable");
  },
};
export function openToNewPeopleStore(): PreferenceStore { return selectStore(memory, durable); }
