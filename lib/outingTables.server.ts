import "server-only";

import { z } from "zod";
import { requireSupabaseAdmin, isSupabaseConfigured } from "@/lib/supabase";
import { storedVenueIds } from "@/lib/venueAliases";
import { lookupCanonicalVenue } from "@/lib/venueIndex";
import { isBusinessVenueKind } from "@/lib/venueKindFilters";
import { resolveWritableVenueId } from "@/lib/venueWriteTarget.server";
import { getVenueDetail } from "@/lib/venueDetailIndex";
import type { Json } from "@/types/database";
import type { createHostedSession } from "@/lib/hostedSession.server";
import type { trialFloor } from "@/lib/outingTableTrial.server";

type Pub = { id: string; name: string };
type Allocation = {
  id: string | null; revision: number; size: number; area: string | null; areaName: string | null;
  status: "unrequested" | "sent" | "held" | "accepted" | "declined" | "cancelled" | "expired";
  verified: boolean; secured: boolean;
};
export type OperatorOuting = Pick<Allocation, "revision" | "size" | "area"> & {
  id: string; status: "sent" | "held" | "accepted"; capacity: number; from: number; until: number;
  areas: { id: string; name: string; free: number }[];
};
type Trial = ReturnType<ReturnType<typeof trialFloor>>;
export type PrepareTable = (start: string, meeting: string, capacity: number) => Pick<Trial, "change" | "edit"> & {
  assignment: Parameters<typeof createHostedSession>[2];
  view(): ReturnType<Trial["view"]> & {
    pub?: string; areaName?: string; partners?: Pub[]; canRequest?: boolean; bookingLink?: string;
  };
};

function pilot() {
  if (!isSupabaseConfigured() || process.env.PUBMAX_HOSTED_OUTINGS !== "1") return [];
  return [...new Set((process.env.PUBMAX_HOSTED_TABLE_VENUES ?? "").split(",").map(id => id.trim()).filter(Boolean))];
}

async function pubFor(id: string) {
  if (!pilot().includes(id)) return null;
  const writable = await resolveWritableVenueId(id);
  if (!writable.ok || writable.venueId !== id) return null;
  const lookup = await lookupCanonicalVenue(id);
  if (lookup.status !== "found" || lookup.venue.retired || !isBusinessVenueKind(lookup.venue.kind)) return null;
  return { id, name: [lookup.venue.name, lookup.venue.borough].filter(Boolean).join(", ") };
}

export async function tablePartners() {
  const pubs = await Promise.all(pilot().map(async id => {
    const pub = await pubFor(id);
    return pub && await rpc<boolean>("available", null, id, {}) ? pub : null;
  }));
  return pubs.filter(pub => pub !== null);
}

export async function canRequestTable(id: unknown, user: string) {
  if (typeof id !== "string" || !await pubFor(id)) return false;
  return await rpc<boolean>("available", user, id, {}) === true;
}

const revision = z.number().int().nonnegative();
const hostCommand = z.strictObject({ type: z.enum(["request", "withdraw"]), revision });
const operatorCommand = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("hold"), id: z.uuid(), revision, areaId: z.uuid(), partySize: z.number().int().min(6).max(20) }),
  z.strictObject({ type: z.enum(["accepted", "declined", "cancelled"]), id: z.uuid(), revision }),
]);

type Operation = "available" | "list" | "read" | z.infer<typeof hostCommand>["type"] | z.infer<typeof operatorCommand>["type"];

async function rpc<T>(op: Operation, user: string | null, venue: string, data: Json) {
  const { data: value, error } = await requireSupabaseAdmin().rpc("outing_table", {
    p_op: op, p_user: user, p_venues: await storedVenueIds(venue), p_data: data,
  });
  if (error?.code === "PGRST202" && op === "available") return null;
  if (error) throw new Error("Table requests unavailable");
  return value as T | null;
}

export async function operatorOutings(user: string, venue: string) {
  if (!pilot().includes(venue)) return undefined;
  const rows = await rpc<OperatorOuting[]>("list", user, venue, {});
  if (!Array.isArray(rows)) throw new Error("Table requests unavailable");
  return rows;
}

export async function decideOutingTable(user: string, venue: string, input: unknown) {
  const parsed = operatorCommand.safeParse(input);
  if (!parsed.success || !pilot().includes(venue)) return false;
  return await rpc<boolean>(parsed.data.type, user, venue, parsed.data) === true;
}

export async function requestOutingTable(user: string, id: string, venue: string, input: unknown) {
  const parsed = hostCommand.safeParse(input);
  if (!parsed.success || !pilot().includes(venue)) return false;
  if (parsed.data.type === "request" && !await canRequestTable(venue, user)) return false;
  return await rpc<boolean>(parsed.data.type, user, venue, { id, revision: parsed.data.revision }) === true;
}

// The occurrence holds the only durable assignment. A reconstructed session cannot simulate an operator.
export function accountFloor(row: Allocation | null = null, pub?: Pub, partners?: Pub[], bookingLink?: string): PrepareTable {
  return (start, meetingName, capacity) => {
    const from = Date.parse(start);
    const venueId = pub?.id ?? "";
    const secured = !!pub && !!row?.id && !!row.area && !!row.areaName && row.status === "accepted" && row.verified && row.secured;
    return {
      assignment: () => row?.id && secured ? {
        requestId: row.id, venueId, meetingName, pub: pub.name, area: row.areaName ?? undefined, revealAt: from - 3600000,
        venue: { read: () => ({ id: row.id!, venueId, revision: row.revision, partySize: row.size, from, secured }) },
      } : null,
      change: () => null,
      edit: () => {},
      view: () => ({
        status: row?.status ?? "unrequested", revision: row?.revision ?? 0, area: row?.area, areas: [],
        size: row?.size ?? capacity, secured, pub: pub?.name, areaName: row?.areaName ?? undefined, partners,
        canRequest: !!pub && row?.verified === true, bookingLink,
      }),
    };
  };
}

export async function loadAccountFloor(user: string, id: string, version: number, venue: string, owner: boolean) {
  const pub = await pubFor(venue);
  if (!pub) return accountFloor(null, undefined, owner ? await tablePartners() : undefined);
  const [row, partners, detail] = await Promise.all([
    rpc<Allocation>("read", user, venue, { id, version }),
    owner ? tablePartners() : undefined,
    owner ? getVenueDetail(venue).catch(() => null) : null,
  ]);
  if (!row) return null;
  return accountFloor(row, pub, partners, detail?.bookingLink || undefined);
}
