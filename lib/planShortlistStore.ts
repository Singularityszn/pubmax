import "server-only";

import { planScheduledEndMs } from "@/lib/inviteExpiry";
import { isPlanId } from "@/lib/planId";
import { shortlistView, type PlanShortlist, type ShortlistMutation, type ShortlistView } from "@/lib/planShortlist";
import { mutateMemoryPlanShortlist, readMemoryPlanShortlist, saveMemoryShortlistOptions } from "@/lib/planStore";
import { matchFixtureKey, matchFixtures, matchScreenings, screeningConfirmations } from "@/lib/sport/matchDay.server";
import { normaliseFixtureTitle } from "@/lib/sport/fixtureIdentity";
import type { Json } from "@/types/database";
import { admin, selectStore } from "@/lib/storeBackend";

const TABLE = "plan_shortlists";
class ShortlistScheduleConflict extends Error {}

type ShortlistRow = {
  organiser_id: string;
  options: PlanShortlist["options"];
  expires_at: string;
  confirmed: PlanShortlist["confirmed"];
  votes: PlanShortlist["votes"];
};

function fromRow(row: ShortlistRow): PlanShortlist {
  return { options: row.options, expiresAt: row.expires_at, confirmed: row.confirmed, votes: row.votes };
}

async function currentShortlistView(id: string, shortlist: PlanShortlist, voterHash?: string): Promise<ShortlistView> {
  const fixture = shortlist.options[0]?.screening?.fixture;
  if (!fixture) return shortlistView(shortlist, voterHash);
  if (shortlist.confirmed) {
    const fixtures = await matchFixtures(Date.now(), true);
    const present = fixtures.some((row) => row.key === fixture.key);
    const confirmations = await screeningConfirmations(fixture.key);
    const alternatives = fixtures.filter((row) => row.key !== fixture.key
      && normaliseFixtureTitle(row.title) === normaliseFixtureTitle(fixture.title));
    const chosen = shortlist.options.find((option) => option.venueId === shortlist.confirmed!.venueId)!;
    const previous = chosen.screening?.scheduleChange;
    const confirmedAt = confirmations.get(chosen.venueId);
    const scheduleChange = !previous && present ? undefined : {
      detectedAt: previous?.detectedAt ?? new Date().toISOString(),
      kickoff: present ? fixture.kickoff : alternatives.length === 1 ? alternatives[0]!.kickoff : previous?.kickoff ?? null,
    };
    const renewed = confirmedAt && scheduleChange?.kickoff === fixture.kickoff && Date.parse(confirmedAt) > Date.parse(scheduleChange.detectedAt);
    const replacementConfirmed = scheduleChange?.kickoff && scheduleChange.kickoff !== fixture.kickoff
      ? (await screeningConfirmations(matchFixtureKey(fixture.title, scheduleChange.kickoff))).has(chosen.venueId) : false;
    const options = shortlist.options.map((option) => {
      if (!option.screening) return option;
      const screening = { ...option.screening };
      delete screening.scheduleChange;
      return { ...option, screening: { ...screening, ...(scheduleChange ? { scheduleChange } : {}) } };
    });
    if (JSON.stringify(options) !== JSON.stringify(shortlist.options)) {
      if (selectStore("memory" as const, "supabase" as const) === "memory") {
        if (!saveMemoryShortlistOptions(id, shortlist.options, options)) throw new ShortlistScheduleConflict();
      } else {
        const { data, error } = await admin().from(TABLE).update({ options: options as unknown as Json })
          .eq("plan_id", id).eq("options", JSON.stringify(shortlist.options)).select("plan_id").maybeSingle();
        if (error) throw new Error("Could not retain the fixture schedule change");
        if (!data) throw new ShortlistScheduleConflict();
      }
    }
    return {
      ...shortlistView({ ...shortlist, options }, voterHash), fixture,
      screeningChanged: scheduleChange ? !(renewed || replacementConfirmed) : !confirmations.has(chosen.venueId),
      screeningScheduleChange: scheduleChange && !renewed ? { kickoff: scheduleChange.kickoff } : null,
    };
  }
  const view = shortlistView(shortlist, voterHash);
  const confirmations = (await matchScreenings(fixture.key)).confirmations;
  const options = view.options.filter((option) => confirmations.has(option.venueId));
  return { ...view, fixture, options };
}

type ReadResult =
  | { status: "found"; view: ShortlistView; inviteToken: string; organiserId: string; expired: boolean }
  | { status: "missing" | "unavailable" };

export async function readPlanShortlist(id: string, token?: string, voterHash?: string): Promise<ReadResult> {
  return readPlanShortlistWithRetry(id, token, voterHash, 2);
}

/**
 * The Plan page reads the shortlist row beside the Plan. The view of a row can save a schedule change,
 * so it waits for `live`: a link to a Plan that is gone, private or past its life saves nothing.
 */
export async function readPlanShortlistBeside(id: string, live: Promise<boolean>): Promise<ReadResult> {
  return isPlanId(id) ? readPlanShortlistWithRetry(id, undefined, undefined, 2, live) : { status: "missing" };
}

async function readPlanShortlistWithRetry(id: string, token: string | undefined, voterHash: string | undefined, retries: number, live?: Promise<boolean>): Promise<ReadResult> {
  try {
    const backend = selectStore("memory" as const, "supabase" as const);
    if (backend === "memory") {
      const record = readMemoryPlanShortlist(id, token);
      if (!record || (live && !(await live))) return { status: "missing" };
      return { status: "found", view: await currentShortlistView(id, record.shortlist, voterHash), inviteToken: record.inviteToken, organiserId: record.organiserId, expired: Date.parse(record.shortlist.expiresAt) <= Date.now() };
    }

    const query = admin().from(TABLE).select("organiser_id,options,expires_at,confirmed,votes,plans!inner(invite_token)")
      .eq("plan_id", id).is("plans.social_owner_account_id", null);
    if (token) query.eq("plans.invite_token", token);
    const { data, error } = await query.maybeSingle();
    if (error) return { status: "unavailable" };
    if (!data || (live && !(await live))) return { status: "missing" };
    const row = data as unknown as ShortlistRow & { plans: { invite_token: string } };
    return { status: "found", view: await currentShortlistView(id, fromRow(row), voterHash), inviteToken: row.plans.invite_token, organiserId: row.organiser_id, expired: Date.parse(row.expires_at) <= Date.now() };
  } catch (error) {
    if (error instanceof ShortlistScheduleConflict && retries > 0) return readPlanShortlistWithRetry(id, token, voterHash, retries - 1, live);
    return { status: "unavailable" };
  }
}

type MutationResult =
  | { status: "saved" | "unchanged"; view: ShortlistView }
  | { status: "screening-changed" | "invalid" | "closed" | "expired" | "full" | "missing" | "forbidden" | "unavailable" };

export async function mutatePlanShortlist(id: string, mutation: ShortlistMutation): Promise<MutationResult> {
  const voterHash = mutation.kind === "vote" ? mutation.voterHash : undefined;
  try {
    const current = await readPlanShortlist(id, mutation.kind === "vote" ? mutation.token : undefined);
    if (current.status !== "found") return { status: current.status };
    if (mutation.kind === "confirm" && current.organiserId !== mutation.hostId) return { status: "forbidden" };
    if (current.view.fixture && !current.view.confirmed) {
      if (!current.view.options.some((option) => option.venueId === mutation.venueId)) return { status: "screening-changed" };
      if (mutation.kind === "confirm" && Date.parse(mutation.startTime) !== Date.parse(current.view.fixture.kickoff)) {
        return { status: "invalid" };
      }
    }
    if (selectStore("memory" as const, "supabase" as const) === "memory") {
      const result = mutateMemoryPlanShortlist(id, mutation);
      return "shortlist" in result
        ? { status: result.status, view: await currentShortlistView(id, result.shortlist, voterHash) }
        : { status: result.status };
    }

    const start = mutation.kind === "confirm" ? mutation.startTime : null;
    const end = start ? planScheduledEndMs(start) : null;
    const { data, error } = await admin().rpc("mutate_plan_shortlist_atomic", {
      p_plan_id: id,
      p_invite_token: mutation.kind === "vote" ? mutation.token : null,
      p_voter_hash: voterHash ?? null,
      p_host_id: mutation.kind === "confirm" ? mutation.hostId : null,
      p_venue_id: mutation.venueId,
      p_start_time: start,
      p_confirmed_expires_at: end === null ? null : new Date(end).toISOString(),
    });
    if (error || !data) return { status: "unavailable" };
    if (data.status === "saved" || data.status === "unchanged") {
      return { status: data.status, view: await currentShortlistView(id, fromRow(data.shortlist), voterHash) };
    }
    return { status: data.status };
  } catch {
    return { status: "unavailable" };
  }
}
