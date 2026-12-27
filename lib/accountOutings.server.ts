import "server-only";

import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { accountFloor, canRequestTable, loadAccountFloor, requestOutingTable } from "@/lib/outingTables.server";
import { calendarExport } from "@/lib/hostCalendar";
import { createOutings, type OutingRecord, type OutingHome, type OutingView } from "@/lib/hostedOutings.server";
import type { HostedInput } from "@/lib/hostedOutingsHttp.server";
import { albumIds, cleanOutingPhoto, fillOutingPhotos, photoRequest, purgeOutingPhotos, saveOutingPhoto } from "@/lib/outingPhotos.server";
import { OUTING_ALBUM_LIMIT, OUTING_PHOTO_MAX_BYTES } from "@/lib/outingPhotoLimits";
import { isLimited } from "@/lib/pintDrops";
import { hashActor, requireSupabaseAdmin } from "@/lib/supabase";
import type { Json } from "@/types/database";

type Loaded = OutingRecord & { actor: string | null; version: number; previousLeads: string[] };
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
  await purgeOutingPhotos();
}

export async function accountCalendar(club: string, subscription: string | null) {
  if (!z.uuid().safeParse(club).success || (subscription !== null && !z.uuid().safeParse(subscription).success)) return null;
  const cards = await call<OutingHome["mine"]>("calendar", null, { club, subscription });
  return cards && calendarExport(cards.map(card => ({ ...card, host: club, meetingPoint: "", stops: [] })),
    club, new Date(), true);
}

function supported(action: Record<string, unknown>) {
  if (action.type !== "activity") return true;
  const a = action.input;
  if (!a || typeof a !== "object" || !("type" in a)) return false;
  if (a.type === "optIn") return "excluded" in a && Array.isArray(a.excluded) && !a.excluded.length;
  return ["optOut", "offer", "accept", "decline", "facilities", "feedback", "withdrawFeedback",
    "volunteer", "reportPayment", "withdrawContribution", "confirmPayment",
    "album", "photo", "removePhoto", "publish", "unshare"].includes(String(a.type));
}

function validPeriod(item: OutingRecord) {
  return item.info.end - Date.parse(item.info.date.start) <= 7 * 86400000;
}

async function prepareTableChange(user: string, input: Command, saved: Loaded, isOwner: boolean) {
  const { info, version } = saved;
  const venue = info.fields.tableVenue;
  if (!info.fields.table || !venue || info.date.cancelled) return { floor: accountFloor() };
  const editing = input.kind === "event" && input.action.type === "edit";
  if (editing) {
    const next = z.object({ tableVenue: z.string() }).safeParse(input.action.edit);
    if (!isOwner || !next.success || (next.data.tableVenue !== venue && !await canRequestTable(next.data.tableVenue, user))) return null;
  }
  const floor = await loadAccountFloor(user, input.id, version, venue, isOwner);
  return { floor, editing };
}

async function prepareUpload(user: string, saved: Loaded, input: unknown) {
  if (saved.info.date.cancelled || !saved.info.settings.albumEnabled || albumIds(saved).length >= OUTING_ALBUM_LIMIT
      || !saved.guests.some(g => g.id === saved.actor && g.party.status === "confirmed")) return null;
  const key = "outing-photo:" + hashActor(user);
  if (await isLimited(key, key, 12, 60_000, { failClosed: true })) return { limited: true };
  return await cleanOutingPhoto(input, OUTING_PHOTO_MAX_BYTES).catch(() => null) ?? { invalidImage: true };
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
    await purgeOutingPhotos(albumIds(saved)).catch(() => undefined);
    return { removed: true };
  }
  if (input.kind === "event" && !isOwner && info.date.visibility === "private"
      && input.invitation !== info.invitation && (input.invitation || !recognised)) return null;
  const venue = info.fields.tableVenue;
  const read = { kind: "event", id, invitation: "", action: { type: "read" } } as const;
  if (input.kind === "event" && input.action.type === "table") {
    if (!isOwner || !info.fields.table || !venue || info.date.cancelled) return null;
    if (!await requestOutingTable(user, id, venue, input.action.command)) return { stale: true };
    return change(user, read);
  }
  const table = await prepareTableChange(user, input, saved, isOwner);
  if (!table) return null;
  if (!table.floor) return { stale: true };
  let upload;
  if (input.kind === "event" && photoRequest(input.action)) {
    const prepared = await prepareUpload(user, saved, input.action.input);
    if (!prepared || !("image" in prepared)) return prepared;
    upload = prepared;
  }
  const original = JSON.parse(JSON.stringify({ info, guests }));
  const date = createOutings(Date.now, [saved], saved.previousLeads, table.floor);
  const view = input.kind === "registration"
    ? date.registration(actor, id, input.key, input.action)
    : date.run(actor, id, input.invitation || (recognised ? info.invitation : ""),
      upload ? { ...input.action, input: upload.input } : input.action);
  if (!view) return null;
  const next = date.snapshot()[0]!;
  if (!validPeriod(next)) return null;
  const changed = !isDeepStrictEqual(original, JSON.parse(JSON.stringify(next)));
  if (changed) {
    const before = albumIds(saved);
    const after = albumIds(next);
    if (upload) {
      const photo = after.find(photoId => !before.includes(photoId));
      if (!photo) return null;
      await saveOutingPhoto(user, photo, upload.image);
    }
    const accepted = await call<boolean>("commit", user, { id, actor, version, blocks: saved.blocks, ...next });
    if (!accepted) return { stale: true };
    await purgeOutingPhotos(before.filter(photo => !after.includes(photo))).catch(() => undefined);
    if (table.editing) return change(user, read);
  }
  return withCurrentPhotos(view, user, actor, next, version + Number(changed));
}

async function withCurrentPhotos(view: OutingView, user: string, actor: string, next: OutingRecord, version: number) {
  if (!view.activities?.photos.length) return view;
  await fillOutingPhotos(view);
  // A withdrawal, rotation or membership change during Storage reads invalidates the whole response.
  const current = await call<Loaded>("load", user, { id: view.id });
  const expectedActor = next.guests.some(g => g.id === actor) ? actor : null;
  if (!current || current.actor !== expectedActor || current.version !== version) return { stale: true };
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
      const events = createOutings(Date.now, [], [], accountFloor());
      const created = events.create(randomUUID(), input.fields, input.nonce);
      if (!created) return null;
      if (created.edit?.table && !await canRequestTable(created.edit.tableVenue, user)) return null;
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
