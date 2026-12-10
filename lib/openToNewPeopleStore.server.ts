import "server-only";

import { selectStore } from "@/lib/storeBackend";
import { requireDynamicSupabaseAdmin } from "@/lib/supabase";

type PreferenceStore = {
  get(accountId: string): Promise<boolean>;
  set(accountId: string, enabled: boolean): Promise<void>;
};
const choices = new Map<string, boolean>();
const memory: PreferenceStore = {
  async get(id) { return choices.get(id) === true; },
  async set(id, enabled) { choices.set(id, enabled); },
};
const durable: PreferenceStore = {
  async get(id) {
    const { data, error } = await requireDynamicSupabaseAdmin().from("private_social_accounts")
      .select("open_to_new_people").eq("id", id).eq("ownership_state", "active").single();
    if (error || typeof data?.open_to_new_people !== "boolean") throw new Error("Preference unavailable");
    return data.open_to_new_people;
  },
  async set(id, enabled) {
    const { data, error } = await requireDynamicSupabaseAdmin().from("private_social_accounts")
      .update({ open_to_new_people: enabled }).eq("id", id).eq("ownership_state", "active")
      .select("id").single();
    if (error || data?.id !== id) throw new Error("Preference unavailable");
  },
};
export function openToNewPeopleStore(): PreferenceStore { return selectStore(memory, durable); }
