import "server-only";

import { randomUUID } from "node:crypto";

import { profileStore } from "@/lib/profileStore";
import type { PubRows } from "@/lib/pubRows.server";
import type { StaffRole } from "@/lib/pubStaff";
import { admin, createDualBackendStore, isUniqueViolation, missingTables } from "@/lib/storeBackend";
import { storedVenueIds } from "@/lib/venueAliases";
import type { OperatorClaim } from "@/lib/venueOperators";
import { venueOperatorsStore } from "@/lib/venueOperatorsStore";
import type { Json } from "@/types/database";

export type ShiftWriter = { actor: string; grant: string; keeper: string };
export type PubWriter = string | ShiftWriter;
type Grant = { id: string; venueId: string; claimId: string; keeper: string; accountId: string; role: StaffRole; accepted: boolean };
type Filter = { venueId: string; accountId?: string } | { venueId?: string; accountId: string };
type Store = {
  read(filter: Filter): Promise<Grant[] | null>;
  invite(venueId: string, owner: OperatorClaim, accountId: string, role: StaffRole): Promise<boolean>;
  change(venueId: string, actor: string, action: "accept" | "leave" | "remove", id: string): Promise<boolean>;
  handles(accounts: string[]): Promise<Map<string, string>>;
};

const grants = new Map<string, Grant & { claim: OperatorClaim }>();
const memory: Store = {
  async read({ venueId, accountId }) {
    const rows: Grant[] = [];
    for (const grant of grants.values()) {
      if (grant.claim.verificationState !== "verified" || !await currentGrant(grant)) { grants.delete(grant.id); continue; }
      if ((!venueId || grant.venueId === venueId) && (!accountId || grant.accountId === accountId)) rows.push(grant);
    }
    return rows;
  },
  async invite(venueId, claim, accountId, role) {
    const current = await venueOperatorsStore().getForAccountVenue(claim.accountId, venueId);
    if (current?.id !== claim.id || current.verificationState !== "verified") return false;
    await memory.read({ venueId });
    const rows = [...grants.values()].filter((row) => row.venueId === venueId);
    if (claim.verificationState !== "verified" || rows.length >= 60 ||
      rows.some((row) => row.accountId === accountId)) return false;
    const id = randomUUID();
    grants.set(id, { id, claim, venueId, claimId: claim.id, keeper: claim.accountId, accountId, role, accepted: false });
    return true;
  },
  async change(venueId, actor, action, id) {
    if (action === "remove" && !await venueOperatorsStore().isVerifiedOperator(actor, venueId)) return false;
    const row = grants.get(id);
    if (!row || row.venueId !== venueId || (action !== "remove" && row.accountId !== actor)) return false;
    if (action === "accept") {
      if (!await currentGrant(row) || grants.get(id) !== row) return false;
      row.accepted = true;
    } else grants.delete(id);
    return true;
  },
  async handles(accounts) {
    const names = new Map<string, string>();
    for (const id of accounts) {
      const name = await profileStore().getHandleByUserId(id);
      if (name) names.set(id, name);
    }
    return names;
  },
};

export const staffNotReady = missingTables("pub_staff");

const durable: Store = {
  async read({ venueId, accountId }) {
    let query = admin().from("pub_staff").select("id,venue_id,claim_id,account_id,role,accepted,keeper_id");
    if (venueId) query = query.eq("venue_id", venueId);
    if (accountId) query = query.eq("account_id", accountId);
    const { data, error } = await query;
    if (error && staffNotReady(new Error(error.message))) return null;
    if (error) throw new Error(error.message);
    return (data ?? []).map((row) => ({
      id: row.id, venueId: row.venue_id, claimId: row.claim_id, accountId: row.account_id, role: row.role,
      accepted: row.accepted, keeper: row.keeper_id,
    }));
  },
  async invite(venueId, owner, accountId, role) {
    const { data, error } = await admin().rpc("manage_pub_staff", {
      p_venues: await storedVenueIds(venueId), p_actor: owner.accountId, p_action: "invite", p_id: owner.id,
      p_account: accountId, p_role: role,
    });
    if (isUniqueViolation(error) || error?.code === "23514") return false;
    if (error) throw new Error(error.message);
    return data === true;
  },
  async change(venueId, actor, action, id) {
    const { data, error } = await admin().rpc("manage_pub_staff", {
      p_venues: await storedVenueIds(venueId), p_actor: actor, p_action: action, p_id: id,
    });
    if (error) throw new Error(error.message);
    return data === true;
  },
  async handles(accounts) {
    if (!accounts.length) return new Map();
    const { data, error } = await admin().from("profiles").select("user_id,handle").in("user_id", accounts).is("tombstoned_at", null);
    if (error) throw new Error(error.message);
    return new Map((data ?? []).map((row) => [row.user_id, row.handle]));
  },
};

export const pubStaffStore = createDualBackendStore(memory, durable);

/** A newer claim under a canonical venue id takes precedence over an old alias. */
export async function currentGrant(grant: Grant): Promise<boolean> {
  const owner = await venueOperatorsStore().getForAccountVenue(grant.keeper, grant.venueId);
  return owner?.verificationState === "verified" && owner.id === grant.claimId;
}

export async function memoryKeeper(writer: PubWriter, venueId: string, count = false): Promise<string> {
  if (typeof writer === "string") return writer;
  const row = grants.get(writer.grant);
  if (!row?.accepted || row.accountId !== writer.actor || row.venueId !== venueId || row.keeper !== writer.keeper
    || (count && row.role !== "manager") || !await currentGrant(row) || grants.get(writer.grant) !== row || row.claim.verificationState !== "verified") throw new Error("Shift ended");
  return writer.keeper;
}

/** Do not fall back to an unguarded owner RPC if the staff schema is unavailable. */
export async function shiftWrite(writer: ShiftWriter, pub: PubRows, action: "open" | "change" | "count", input: Json) {
  const { data, error } = await admin().rpc("work_pub_shift", {
    p_grant: writer.grant, p_actor: writer.actor, p_venue_ids: pub.ids, p_writers: pub.writers, p_action: action, p_input: input,
  });
  if (error) throw new Error(error.message);
  return data;
}
