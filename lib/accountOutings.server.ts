import "server-only";

import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { calendarExport } from "@/lib/hostCalendar";
import { createOutings, type OutingRecord, type OutingHome } from "@/lib/hostedOutings.server";
import type { HostedInput } from "@/lib/hostedOutingsHttp.server";
import { requireSupabaseAdmin } from "@/lib/supabase";
import type { Json } from "@/types/database";

type Loaded = OutingRecord & { actor: string | null; version: number; returning: number };
type Command = Extract<HostedInput, { kind: "event" | "registration" }>;
type Operation = "create" | "commit" | "load" | "forget" | "subscription" | "home" | "calendar" | "purge"
  | "publisher" | "publish" | "revokePublisher";

async function call<T>(op: Operation, user: string | null, input: unknown) {
  const { data, error } = await requireSupabaseAdmin().rpc("outing_store", {
    p_op: op, p_user: user, p_data: input as Json,
  });
  if (error) {
    if (op === "purge" && error.code === "PGRST202" && process.env.PUBMAX_HOSTED_OUTINGS !== "1") return null;
    throw new Error("Outing storage unavailable");
  }
  return data as T | null;
}

export async function purgeExpiredOutings() {
  await call("purge", null, {});
}

export async function accountCalendar(club: string, subscription: string | null) {
  if (!z.uuid().safeParse(club).success || (subscription !== null && !z.uuid().safeParse(subscription).success)) return null;
  const cards = await call<OutingHome["mine"]>("calendar", null, { club, subscription });
  return cards && calendarExport(cards.map(card => ({ ...card, host: club, meetingPoint: "", stops: [] })),
    club, new Date(), true);
}

function supported(action: Record<string, unknown>) {
  if (action.type === "table") return false;
  if (action.type !== "activity") return true;
  const a = action.input;
  if (!a || typeof a !== "object" || !("type" in a)) return false;
  // Contacts, images, money and third-party preferences are outside the account store.
  if (a.type === "optIn") return "excluded" in a && Array.isArray(a.excluded) && !a.excluded.length;
  return ["optOut", "offer", "accept", "decline", "facilities", "feedback", "withdrawFeedback"].includes(String(a.type));
}

function validPeriod(item: OutingRecord) {
  return item.info.end - Date.parse(item.info.date.start) <= 7 * 86400000;
}

async function change(user: string, input: Command) {
  const { id } = input;
  if (input.kind === "event" && !supported(input.action)) return null;
  const saved = await call<Loaded>("load", user, { id });
  if (!saved) return null;
  const actor = saved.actor ?? randomUUID();
  const { info, guests, version } = saved;
  // Only a verified existing member can reopen a private date via Your dates.
  const participant = guests.find(g => g.id === saved.actor);
  const recognised = participant?.listed === true;
  const isOwner = actor === info.owner;
  if (input.kind === "event" && input.action.type === "forget") {
    if (!participant || !(await call<boolean>("forget", user, { id }))) return null;
    return { removed: true };
  }
  if (input.kind === "event" && !isOwner && info.date.visibility === "private"
      && input.invitation !== info.invitation && (input.invitation || !recognised)) return null;
  const original = JSON.parse(JSON.stringify({ info, guests }));
  const date = createOutings(Date.now, [saved]);
  const view = input.kind === "registration"
    ? date.registration(actor, id, input.key, input.action)
    : date.run(actor, id, input.invitation || (recognised ? info.invitation : ""), input.action);
  if (!view) return null;
  const next = date.snapshot()[0]!;
  if (!validPeriod(next)) return null;
  if (!isDeepStrictEqual(original, JSON.parse(JSON.stringify(next)))) {
    const accepted = await call<boolean>("commit", user, { id, actor, version, blocks: saved.blocks, ...next });
    if (!accepted) return { stale: true };
  }
  if (view.roster && isOwner) view.roster.returning = saved.returning;
  return view;
}

export async function accountOuting(user: string | null, input: HostedInput) {
  if (input.kind === "home") {
    if (!user && !input.club) return null;
    if (input.club !== undefined && !z.uuid().safeParse(input.club).success) return null;
    return call<OutingHome>("home", user, input);
  }
  if (!user) return null;
  switch (input.kind) {
    case "publisher":
      return await call<boolean>("publisher", user, input) ? { calendar: input.club } : null;
    case "publish":
    case "revokePublisher":
      if (!await call<boolean>(input.kind, user, input)) return null;
      return call<OutingHome>("home", user, { club: input.club });
    case "subscription":
      return call<OutingHome>(input.kind, user, input);
    case "create": {
      const events = createOutings(Date.now);
      const created = events.create(randomUUID(), input.fields, input.nonce);
      if (!created || created.edit?.targetPence || created.edit?.table) return null;
      const dates = events.snapshot();
      if (!dates.every(validPeriod)) return null;
      const id = await call<string>("create", user, { dates, nonce: input.nonce });
      return id ? change(user, { kind: "event", id, invitation: "", action: { type: "read" } }) : null;
    }
    case "event":
    case "registration":
      return change(user, input);
  }
}
