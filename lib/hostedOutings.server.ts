import "server-only";

import { randomUUID } from "node:crypto";
import { z } from "zod";
import { calendarExport, editHostDate, hostDate, weeklyDates } from "@/lib/hostCalendar";
import { createHostedNight } from "@/lib/hostedNight.server";
import { createHostedSession } from "@/lib/hostedSession.server";
import type { PrepareTable } from "@/lib/outingTables.server";
import { trialFloor } from "@/lib/outingTableTrial.server";
import { deliveryPreview, guestPreview } from "@/lib/organiserAudience";
import { createOutingActivities } from "@/lib/outingActivities.server";

const label = z.string().trim().min(1).max(80);
const short = z.string().trim().max(120);
const counter = z.number().int().nonnegative();
const details = z.strictObject({
  title: label, organiser: label, meetingPoint: label, fallback: short, after: short,
  start: label, finish: short, format: z.enum(["walk", "coffee", "dinner", "activity", "crawl"]),
  visibility: z.enum(["public", "private"]), hideGuests: z.boolean(), capacity: counter.min(4).max(20),
  weeks: counter.min(1).max(12), targetPence: counter.max(1000000), question: short, table: z.boolean().default(false),
  tableVenue: z.string().min(1).max(120).optional(),
}).refine((fields) => !fields.table || fields.capacity >= 6);
const action = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("read") }),
  z.strictObject({ type: z.literal("rotate") }),
  z.strictObject({ type: z.literal("cancel") }),
  z.strictObject({ type: z.literal("remind") }),
  z.strictObject({ type: z.literal("schedule"), minutes: z.union([z.literal(60), z.literal(1440)]), revision: counter }),
  z.strictObject({ type: z.literal("unschedule"), revision: counter }),
  z.strictObject({ type: z.literal("follow") }),
  z.strictObject({ type: z.literal("unfollow") }),
  z.strictObject({ type: z.literal("withdraw") }),
  z.strictObject({ type: z.literal("edit"), edit: details, revision: counter }),
  z.strictObject({ type: z.literal("register"), names: z.array(label.max(32)).min(1).max(5), standby: z.boolean(),
    answer: z.boolean().optional(), source: z.enum(["page", "link"]).optional(), revision: counter.optional() }),
  z.strictObject({ type: z.literal("registration"), enabled: z.boolean() }),
  z.strictObject({ type: z.literal("acknowledge"), reference: z.uuid(), revision: counter }),
  z.strictObject({ type: z.enum(["cohost", "staff"]), id: label, enabled: z.boolean() }),
  z.strictObject({ type: z.enum(["approve", "reject", "absent", "release"]), id: label }),
  z.strictObject({ type: z.enum(["accept", "decline"]), offerId: counter }),
  z.strictObject({ type: z.literal("scan"), code: label, start: label }),
  z.strictObject({ type: z.literal("report"), problem: z.enum(["running_late", "lost"]) }),
  z.strictObject({ type: z.literal("activity"), input: z.unknown() }),
  z.strictObject({ type: z.literal("table"), command: z.unknown() }),
]);

type DateEntry = NonNullable<ReturnType<typeof hostDate>>;
type Fields = z.infer<typeof details>;
type Entry = ReturnType<typeof newEntry>;
type Registration = { key: string; service: NonNullable<ReturnType<ReturnType<typeof createHostedNight>["connect"]>> };
const endOf = (date: DateEntry) => date.finish ? Date.parse(date.finish) : Date.parse(date.start) + 4 * 3600_000;
const isActive = (status?: string) => status === "confirmed" || status === "pending" || status === "waiting" || status === "offered";

function newEntry(date: DateEntry, owner: string, fields: Fields, clock: () => number, prepare: PrepareTable) {
  const crew: Parameters<typeof createHostedNight>[0] = {
    crewId: date.id, startsAt: date.start, visibility: date.visibility === "private" ? "private" : "open",
    phase: "planning", owner: { memberId: owner, handle: date.host }, occupiedPlaces: 1,
    members: [{ memberId: owner, handle: date.host, role: "owner", joinedAt: new Date(clock()).toISOString() }],
    admission: { acceptsRequests: true, capacity: fields.capacity },
  };
  const options: Parameters<typeof createHostedNight>[1] = {
    partyLimit: Math.min(5, fields.capacity - 1), offerMs: 30 * 60_000, clock,
    questions: fields.question ? [{ id: "extra", required: false }] : [],
    door: { opensAt: new Date(Date.parse(date.start) - 3600_000).toISOString(), closesAt: new Date(endOf(date)).toISOString() },
  };
  const table = fields.table ? prepare(date.start, date.meetingPoint, fields.capacity) : null;
  const session = table && createHostedSession(crew, options, table.assignment);
  const night = session?.night ?? createHostedNight(crew, options);
  const people = new Map([[owner, { names: [fields.organiser], answer: undefined as boolean | undefined, source: "host" }]]);
  return {
    date, owner, fields, night, people, invitation: String(randomUUID()), activities: createOutingActivities(date.id, fields.targetPence),
    reminders: new Set<string>(), delivered: new Map<string, number>(), staff: new Set<string>(),
    scheduled: null as number | null,
    integration: null as Registration | null, table, session,
  };
}

function card(entry: Entry) {
  const { id, title, start, finish, format, visibility, cancelled, host, revision } = entry.date;
  return { id, title, start, finish, format, visibility, cancelled, revision, club: host, organiser: entry.fields.organiser };
}

function attendance(entry: Entry, returning: Set<string>) {
  const parties = entry.night.host(entry.owner)!.parties.filter(p => p.id !== entry.owner && isActive(p.status));
  return (["link", "page", "embed"] as const).map(source => {
    const replies = parties.filter(p => entry.people.get(p.id)?.source === source);
    return {
      source, replies: replies.length,
      confirmed: replies.reduce((n, p) => n + (p.status === "confirmed" ? p.size : 0), 0),
      arrivals: replies.reduce((n, p) => n + p.arrived, 0),
      returning: replies.filter(p => p.leadArrived && returning.has(p.id)).length,
    };
  });
}

function meeting(entry: Entry, actor: string) {
  const { night, owner } = entry;
  const member = night.guest(actor);
  const active = member?.status === "confirmed";
  const reveal = entry.session && active && actor !== owner ? entry.session.reveal(actor) : null;
  const authorised = actor === owner || (active && (!entry.session || reveal?.status === "revealed"));
  const table = entry.table?.view();
  const awaitingTable = !!table && !table.secured;
  const me = awaitingTable && active ? { ...member, status: "unavailable" as const } : member;
  return { active, reveal, authorised, me, awaitingTable, table: actor === owner ? table ?? null : null };
}

function summary(entry: Entry, actor: string, now: number, result: string, returning = new Set<string>()) {
  const { night, date, people, fields, owner, activities } = entry;
  const { manage, scan } = night.permissions(actor);
  const { active, reveal, authorised, me, awaitingTable, table } = meeting(entry, actor);
  const list = night.host(owner)!;
  const members = list.parties.filter((p) => p.status === "confirmed");
  const displayed = guestPreview({
    counts: { going: list.totals.confirmed, maybe: 0 },
    guests: members.flatMap((p) => (people.get(p.id)?.names ?? []).map((displayName) => ({ id: p.id, displayName, status: "going" as const }))),
  }, { names: !fields.hideGuests, count: !fields.hideGuests, activity: false },
  { role: "member", state: authorised && active ? "active" : "left" }, "event");
  const roster = manage ? {
    returning: returning.size,
    sources: owner === actor ? attendance(entry, returning) : null,
    scheduled: entry.scheduled,
    minutesUntilStart: (Date.parse(date.start) - now) / 60000,
    eligible: members.filter(p => entry.reminders.has(p.id) && entry.delivered.get(p.id) !== date.revision).length,
    totals: list.totals,
    parties: list.parties.map((person) => ({
      ...person, ...people.get(person.id), owner: person.id === owner, cohost: person.id !== owner && night.permissions(person.id).manage,
      staff: entry.staff.has(person.id), reminded: entry.delivered.get(person.id) === date.revision,
    })),
  } : null;
  return {
    id: date.id, club: date.host, date: card(entry), me, roster, owner: owner === actor, scan, result,
    registrationRevision: 0, table, reveal, awaitingTable,
    integration: actor === owner && entry.integration && now < Date.parse(date.start)
      ? { key: entry.integration.key, delivery: entry.integration.service.delivery() } : null,
    invitation: owner === actor ? entry.invitation : "", edit: owner === actor ? fields : null,
    details: authorised && !date.cancelled ? { meetingPoint: date.meetingPoint, fallback: fields.fallback, after: fields.after } : null,
    displayed, ended: now >= endOf(date), question: !date.cancelled ? fields.question : "",
    names: people.get(actor)?.names ?? [], answer: people.get(actor)?.answer, maxParty: night.form().partyLimit,
    reminder: entry.reminders.has(actor), reminded: entry.delivered.get(actor) === date.revision && !date.cancelled,
    activities: date.cancelled ? null : activities.view(actor, owner, active,
      members.map(({ id }) => ({ id, name: authorised ? people.get(id)?.names[0]?.trim().split(/\s+/, 1)[0] : undefined })), now, endOf(date)),
  };
}

function editDate(entry: Entry, actor: string, command: Extract<z.infer<typeof action>, { type: "edit" }>, now: number) {
  const { date, night, fields, owner } = entry;
  const host = owner === actor;
  if (!host || command.revision !== date.revision) return null;
  const { title, start, finish, visibility, meetingPoint, fallback, after, hideGuests } = command.edit;
  const next = editHostDate(date, { title, start, finish: finish || null, visibility, meetingPoint });
  if (!next || Date.parse(next.start) <= now) return null;
  if ((next.start !== date.start || next.finish !== date.finish) && !night.move(owner, next.start, endOf(next))) return null;
  if (visibility === "private" && date.visibility === "public") entry.invitation = randomUUID();
  if (visibility === "public" && date.visibility === "private") entry.activities.withdrawSharing();
  if (visibility !== date.visibility || next.start !== date.start) {
    disconnect(entry);
    night.publish(actor, visibility === "public");
  }
  entry.table?.edit(next.start, meetingPoint);
  entry.date = next;
  entry.scheduled = null;
  entry.fields = { ...fields, title, start, finish, visibility, meetingPoint, fallback, after, hideGuests,
    ...(fields.table && { tableVenue: command.edit.tableVenue }) };
  return "updated";
}

function disconnect(entry: Entry) {
  entry.integration?.service.revoke();
  entry.integration = null;
}

function leave(entry: Entry, id: string) {
  entry.reminders.delete(id);
  entry.delivered.delete(id);
  entry.staff.delete(id);
  entry.night.act(entry.owner, { type: "staff", id, enabled: false });
  entry.activities.leave(id);
}

function tableAction(entry: Entry, actor: string, input: unknown) {
  if (!entry.table || actor !== entry.owner) return null;
  const { confirmed, offered } = entry.night.host(actor)!.totals;
  return entry.table.change(input, confirmed + offered) ? "updated" : null;
}

function registrationLink(entry: Entry, enabled: boolean) {
  if (!enabled) { disconnect(entry); return "updated"; }
  if (entry.date.visibility !== "public") return null;
  if (entry.integration) return "updated";
  const service = entry.night.connect(entry.owner, () => entry.date.visibility === "public" ? {
    kind: "public", crewId: entry.date.id, startsAt: entry.date.start, acceptsRequests: true, hostHandle: entry.date.host,
  } : null);
  if (!service) return null;
  entry.integration = { key: randomUUID(), service };
  return "updated";
}

function registerParty(entry: Entry, actor: string, command: Extract<z.infer<typeof action>, { type: "register" }>) {
  const { fields, night } = entry;
  const member = night.guest(actor);
  if (entry.table && !entry.table.view().secured) return "unavailable";
  if (command.answer !== undefined && !fields.question) return null;
  const result = night.act(actor, { type: "register", size: command.names.length, standby: command.standby });
  if (member?.status === "confirmed" && result === "pending") leave(entry, actor);
  if (["pending", "confirmed", "unchanged"].includes(result)) {
    entry.people.set(actor, { names: command.names, answer: command.answer, source: entry.people.get(actor)?.source ?? command.source ?? "page" });
  }
  return result;
}

function postReminder(entry: Entry, now: number) {
  const { date, reminders, night } = entry;
  if (entry.scheduled && entry.scheduled > now) return;
  const recipients = deliveryPreview(
    { eventId: date.id, revision: date.revision, channel: "inApp", when: entry.scheduled ?? now },
    { id: date.id, revision: date.revision, start: Date.parse(date.start), cancelled: date.cancelled },
    [...reminders].map(id => ({ id, channels: ["inApp"], reply: "going",
      state: night.guest(id)?.status === "confirmed" ? "active" : "left" })), now,
  );
  for (const id of recipients) entry.delivered.set(id, date.revision);
  entry.scheduled = null;
}

function reminderAction(entry: Entry, command: Extract<z.infer<typeof action>, { type: "schedule" | "unschedule" | "remind" }>, now: number) {
  const { date } = entry;
  if (command.type === "remind") {
    if (now >= Date.parse(date.start)) return null;
    entry.scheduled = null;
    postReminder(entry, now);
    return "reminded";
  }
  if (date.revision !== command.revision) return null;
  const due = command.type === "schedule" ? Date.parse(date.start) - command.minutes * 60000 : null;
  if (due !== null && due <= now) return null;
  entry.scheduled = due;
  return "updated";
}

function update(entry: Entry, actor: string, command: z.infer<typeof action>, now: number): string | null {
  const { date, night, owner, activities } = entry;
  const host = actor === owner;
  const { manage, scan } = night.permissions(actor);
  const member = night.guest(actor);
  if (entry.scheduled && entry.scheduled <= now) postReminder(entry, now);
  if (command.type === "read") return "read";
  if (date.cancelled) return null;
  switch (command.type) {
    case "edit": return editDate(entry, actor, command, now);
    case "table": return tableAction(entry, actor, command.command);
    case "registration": return host ? registrationLink(entry, command.enabled) : null;
    case "acknowledge": return host && entry.integration?.service.receipt(command) ? "updated" : null;
    case "cancel": {
      if (!host) return null;
      const cancelled = editHostDate(date, { cancelled: true });
      if (!cancelled) return null;
      entry.date = cancelled;
      entry.scheduled = null;
      disconnect(entry);
      night.act(actor, { type: "cancel" });
      return "cancelled";
    }
    case "rotate":
      if (!host) return null;
      entry.invitation = randomUUID();
      return "rotated";
    case "register": return registerParty(entry, actor, command);
    case "scan": return scan ? night.scan(actor, command.start, command.code).status : null;
    case "schedule":
    case "unschedule":
    case "remind":
      return manage ? reminderAction(entry, command, now) : null;
    case "follow":
    case "unfollow":
      if (command.type === "follow" && member?.status !== "confirmed") return null;
      if (command.type === "follow") entry.reminders.add(actor);
      else { entry.reminders.delete(actor); entry.delivered.delete(actor); }
      return "updated";
    case "activity": {
      const confirmed = night.host(owner)!.parties.filter((p) => p.status === "confirmed");
      return activities.change(actor, owner, member?.status === "confirmed", confirmed, now, endOf(date), date.visibility, command.input);
    }
    default: return rosterAction(entry, actor, command);
  }
}

function rosterAction(entry: Entry, actor: string, command: Extract<z.infer<typeof action>,
  { type: "approve" | "reject" | "absent" | "release" | "cohost" | "staff" | "withdraw" | "accept" | "decline" | "report" }>) {
  const { night, owner } = entry;
  const host = actor === owner;
  if ((command.type === "staff" || command.type === "cohost") && (!host || command.id === actor
      || (command.enabled && night.guest(command.id)?.status !== "confirmed"))) return null;
  const result = night.act(actor, command);
  if (result === "denied") return null;
  if (command.type === "staff" && result === "updated") {
    if (command.enabled) entry.staff.add(command.id);
    else entry.staff.delete(command.id);
  }
  if (result === "cancelled" || result === "declined") {
    const id = "id" in command ? command.id : actor;
    leave(entry, id);
  }
  return result;
}

function record(entry: Entry) {
  const { date, owner, fields, invitation, night, activities } = entry;
  const state = night.saved();
  const info = {
    date, owner, fields, invitation, sequence: state.sequence, occupied: state.occupiedElsewhere, settings: activities.settings(),
    registration: entry.integration?.key, card: card(entry), end: endOf(date), scheduled: entry.scheduled,
  };
  const guests = state.parties.map((party) => {
    const { id } = party;
    const active = isActive(party.status) && !date.cancelled;
    const confirmed = active && party.status === "confirmed";
    return {
      id, party, listed: isActive(party.status), person: active ? entry.people.get(id) : undefined,
      staff: confirmed && state.staff.includes(id), cohost: confirmed && state.roles.get(id) === "cohost",
      reminder: confirmed && entry.reminders.has(id), delivered: confirmed ? entry.delivered.get(id) : undefined,
      activity: confirmed ? activities.saved(id) : undefined, subscription: entry.integration?.service.saved(id),
      contribution: date.cancelled ? undefined : activities.contribution(id),
    };
  });
  return { info, guests };
}
export type OutingRecord = ReturnType<typeof record> & { blocks?: [string, string][] };

function restore(record: OutingRecord, clock: () => number, prepare: PrepareTable) {
  const { info, guests } = record;
  const entry = newEntry(info.date, info.owner, info.fields, clock, prepare);
  entry.invitation = info.invitation;
  entry.night.restore(guests.map(g => g.party), guests.filter(g => g.staff).map(g => g.id),
    guests.filter(g => g.cohost).map(g => g.id), info.sequence, info.date.cancelled, info.occupied);
  entry.activities.restore(info.settings, guests, record.blocks);
  entry.scheduled = info.scheduled ?? null;
  if (info.registration && !info.date.cancelled && Date.parse(info.date.start) > clock()) {
    registrationLink(entry, true);
    if (entry.integration) entry.integration.key = info.registration;
  }
  for (const g of guests) {
    if (g.person) entry.people.set(g.id, g.person);
    if (g.staff) entry.staff.add(g.id);
    if (g.reminder) entry.reminders.add(g.id);
    if (g.delivered !== undefined) entry.delivered.set(g.id, g.delivered);
    if (g.subscription) entry.integration?.service.restore(g.id, g.subscription);
  }
  return entry;
}

export function createOutings(clock: () => number, saved: OutingRecord[] = [], previousLeads: readonly string[] = [],
  prepare: PrepareTable = trialFloor(clock)) {
  const entries = new Map<string, Entry>();
  const attempts = new Map<string, string>();
  const clubs = new Map<string, string>();
  const subscriptions = new Map<string, Map<string, string>>();
  for (const item of saved) {
    const entry = restore(item, clock, prepare);
    entries.set(entry.date.id, entry);
    clubs.set(entry.owner, entry.date.host);
  }
  function create(actor: string, input: unknown, nonce: string) {
    const parsed = details.safeParse(input);
    if (!parsed.success || !actor || !nonce) return null;
    const key = JSON.stringify([actor, nonce]);
    const previous = entries.get(attempts.get(key) ?? "");
    if (previous) return summary(previous, actor, clock(), "created");
    const fields = parsed.data;
    const club = clubs.get(actor) ?? randomUUID();
    const first = hostDate({ ...fields, id: randomUUID(), host: club, finish: fields.finish || null });
    if (!first || Date.parse(first.start) <= clock() || entries.size + fields.weeks > 250) return null;
    const dates = weeklyDates(first, fields.weeks);
    if (!dates.length) return null;
    const series = dates.map((date) => newEntry(date, actor, fields, clock, prepare));
    clubs.set(actor, club);
    for (const entry of series) entries.set(entry.date.id, entry);
    attempts.set(key, first.id);
    return summary(series[0]!, actor, clock(), "created");
  }
  function run(actor: string, id: string, invitation: string, input: unknown) {
    const entry = entries.get(id);
    if (!entry || !actor || (entry.owner !== actor && entry.date.visibility === "private" && entry.invitation !== invitation)) return null;
    const parsed = action.safeParse(input);
    if (!parsed.success) return null;
    const now = clock();
    const result = update(entry, actor, parsed.data, now);
    if (result === null) return null;
    return summary(entry, actor, now, result, entry.owner === actor ? returning(entry) : undefined);
  }
  function returning(entry: Entry) {
    const arrived = entry.night.host(entry.owner)!.parties.filter((p) => p.id !== entry.owner && p.leadArrived);
    if (!arrived.length || entry.date.cancelled) return new Set<string>();
    const previous = new Set(previousLeads);
    for (const old of entries.values()) {
      if (old.date.host !== entry.date.host || old.date.cancelled || endOf(old.date) > Date.parse(entry.date.start)) continue;
      for (const party of old.night.host(old.owner)!.parties) if (party.leadArrived) previous.add(party.id);
    }
    return new Set(arrived.filter(({ id }) => previous.has(id)).map(p => p.id));
  }
  function registration(actor: string, id: string, key: string, input: unknown) {
    const entry = entries.get(id);
    if (!actor || !entry?.integration || key !== entry.integration.key || entry.date.visibility !== "public"
      || entry.date.cancelled || clock() >= Date.parse(entry.date.start)) return null;
    const parsed = action.safeParse(input);
    if (!parsed.success) return null;
    const command = parsed.data;
    const { service } = entry.integration;
    if (command.type === "register") {
      if (entry.table && !entry.table.view().secured) return null;
      const confirmed = entry.night.guest(actor)?.status === "confirmed";
      if (command.answer !== undefined && !entry.fields.question) return null;
      const prior = service.current(actor);
      if (prior && prior.revision !== (command.revision ?? 0)) {
        const person = entry.people.get(actor);
        if (!person || person.answer !== command.answer || person.names.length !== command.names.length
          || person.names.some((name, index) => name !== command.names[index])) return null;
      }
      const reply = service.register(actor, command.revision ?? 0, { size: command.names.length, standby: command.standby });
      if (!reply) return null;
      if (confirmed && reply.status === "pending") leave(entry, actor);
      if (reply.status === "pending" || reply.status === "confirmed") {
        entry.people.set(actor, { names: command.names, answer: command.answer, source: entry.people.get(actor)?.source ?? "embed" });
      }
    } else if (command.type !== "read") return null;
    const view = summary(entry, actor, clock(), "read");
    const me = view.me && { ...view.me, codes: [], offer: null, hostLate: false, help: null };
    return { ...view, owner: false, scan: false, edit: null, me, details: null, invitation: "", roster: null,
      integration: null, registrationRevision: service.current(actor)?.revision ?? 0, reveal: null, table: null,
      activities: null, displayed: {}, reminder: false, reminded: false };
  }
  function home(actor: string, club?: string) {
    const all = [...entries.values()].sort((a, b) => a.date.start.localeCompare(b.date.start));
    const publicDates = all.filter((e) => e.date.visibility === "public" && !e.date.cancelled && Date.parse(e.date.start) > clock()
      && (!club || e.date.host === club)).map(card);
    const mine = club ? [] : all.filter((e) => e.owner === actor || (e.date.visibility === "public" && isActive(e.night.guest(actor)?.status))).map(card);
    return { mine, publicDates, subscription: club ? subscriptions.get(club)?.get(actor) ?? null : null,
      canFollow: !!club && [...clubs.values()].includes(club) };
  }
  function subscribe(actor: string, club: string, follow: boolean) {
    if (!actor || ![...clubs.values()].includes(club)) return null;
    const followers = subscriptions.get(club) ?? new Map<string, string>();
    if (follow && !followers.has(actor)) followers.set(actor, randomUUID());
    if (!follow) followers.delete(actor);
    subscriptions.set(club, followers);
    return home(actor, club);
  }
  function calendar(club: string, subscription?: string | null) {
    if (![...clubs.values()].includes(club)) return null;
    if (subscription != null && ![...subscriptions.get(club)?.values() ?? []].includes(subscription)) return null;
    return calendarExport([...entries.values()].map((e) => ({ ...e.date, meetingPoint: "" })), club, new Date(clock()), true);
  }
  return { create, run, home, calendar, subscribe, registration, snapshot: () => [...entries.values()].map(record) };
}
export type OutingView = ReturnType<typeof summary>;
export type OutingHome = ReturnType<ReturnType<typeof createOutings>["home"]> & {
  publishers?: { id: string; name: string | null; enabled: boolean }[] | null;
  publishing?: boolean | null;
  past?: ReturnType<typeof card>[];
};
