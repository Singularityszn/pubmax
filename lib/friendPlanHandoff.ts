import { readProviderAccountSignal } from "@/lib/authProviderRevision";
import type { FriendInvite } from "@/lib/friendAvailability";
import { nightAreaCityIdForSlug, type NightAreaSlug } from "@/lib/nightAreaSlugs";
import type { NightContext } from "@/lib/nightPlanning";
import { planNightIntake } from "@/lib/planNight";
import { startPlanDraft } from "@/lib/startPlanDraft";
import { ukMeetingTime } from "@/lib/ukMeetingTime";

type Selection = { accountId: string; viewer: string; day: string; friends: FriendInvite[] };
type Destination = { draftKey: string | undefined } | { planId: string };
type Handoff = Selection & { destination: Destination; account: AbortSignal };

let held: Handoff | null = null;

function releaseHandoff() {
  held = null;
}

export function friendInviteList(destination: Destination, accountId?: string, viewer?: string | null) {
  if (!held || held.account.aborted || accountId !== held.accountId || viewer !== held.viewer) return null;
  const saved = held.destination;
  if ("planId" in saved) return "planId" in destination && saved.planId === destination.planId ? held : null;
  return "draftKey" in destination && saved.draftKey === destination.draftKey ? held : null;
}

export function bindFriendInvites(key: string | undefined, accountId: string | undefined, planId: string) {
  if (!key || !held || held.account.aborted || held.accountId !== accountId) return;
  if ("draftKey" in held.destination && held.destination.draftKey === key) held.destination = { planId };
}

function savedChoices(profile: NightContext): Partial<NightContext> {
  const { budget, zeroProof, drinkCategory, drinkServing, beerId, wetherspoonsPreferred,
    atmosphere, foodNeeds, accessibility, transportConstraints } = profile;
  return { budget, zeroProof, drinkCategory, drinkServing, beerId, wetherspoonsPreferred,
    atmosphere, foodNeeds, accessibility, transportConstraints };
}

export function startFriendPlan(
  { accountId, viewer, day, friends, area, time, preferences }: Selection & {
    area: NightAreaSlug | null; time: string; preferences: NightContext | null;
  },
  confirmReplace: () => boolean,
) {
  const startTime = day + "T" + time;
  if (!ukMeetingTime(startTime) || friends.some(friend => friend.source.day !== day)) return "invalid";
  const account = readProviderAccountSignal();
  const groupSize = friends.length ? friends.length + 1 : null;
  const budgetLimitPence = preferences?.budgetLimitPence ?? null;
  const draftKey = crypto.randomUUID();
  const result = startPlanDraft([], () => confirmReplace() && !account.aborted, {
    cityId: nightAreaCityIdForSlug(area) ?? "london", startTime,
    night: {
      friendDraftKey: draftKey,
      requestIntake: planNightIntake({ area, groupSize, budgetLimitPence, description: "" }),
      explicitNightContext: { ...(preferences && savedChoices(preferences)), partyType: "friends", nightArea: area },
    },
  });
  if (result === "started") {
    held = friends.length ? { accountId, viewer, day, friends, destination: { draftKey }, account } : null;
    if (held) account.addEventListener("abort", releaseHandoff, { once: true });
  }
  return result;
}
