import { CITIES } from "@/lib/cities";
import { PAL_ASK_LIMIT } from "@/lib/palNightAsk";
import { cityIdFromVenueId, isNationalBaseVenueId } from "@/lib/cityVenueIds";
import { visibleShare } from "@/lib/groupPicks";
import type { MessageVenueCard } from "@/lib/messageAttachments";
import { cleanPollOptions, POLL_MAX_OPTIONS, POLL_OPTION_MAX } from "@/lib/messagePoll";
import type { MessageDTO } from "@/lib/messages";
import { isPlanStopCount } from "@/lib/planStopCount";
import { isPlannablePubId } from "@/lib/repeatNight";
import { isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";

export function groupMemories(conversationId: string, messages: readonly MessageDTO[]) {
  const photos: MessageDTO[] = [];
  const polls: MessageDTO[] = [];
  for (const message of messages.toReversed()) {
    if (!visibleShare(conversationId, message)) continue;
    if (message.attachment?.kind === "photo") photos.push(message);
    if (message.attachment?.kind === "poll") polls.push(message);
  }
  return { photos, polls };
}

export const activityPoll = {
  question: "What shall we do next?",
  options: ["Pub quiz", "Live music", "Walk and a coffee", "Dinner", "Alcohol-free evening"],
} as const;
type Activity = typeof activityPoll.options[number];

/** Only the latest unedited activity ballot counts. Do not carry a chat label into Pal. */
export function pollActivity(polls: readonly MessageDTO[]): Activity | null {
  for (const { attachment } of polls) {
    if (attachment?.kind !== "poll" || attachment.poll.question !== activityPoll.question) continue;
    const { options, totalVotes } = attachment.poll;
    if (options.length !== activityPoll.options.length ||
        options.some(({ index, label, votes }, i) => index !== i || label !== activityPoll.options[i] ||
          !Number.isSafeInteger(votes) || votes < 0) ||
        options.reduce((sum, option) => sum + option.votes, 0) !== totalVotes) return null;
    const best = Math.max(...options.map(option => option.votes));
    const winners = options.filter(option => option.votes === best);
    return best >= 2 && winners.length === 1 ? activityPoll.options[winners[0]!.index] ?? null : null;
  }
  return null;
}

export function groupStopCity(card: MessageVenueCard) {
  if (!card.planUrl || !isPlannablePubId(card.venueId) || isNationalBaseVenueId(card.venueId) ||
    isVerifiedClosedVenue(card.venueId)) return null;
  return cityIdFromVenueId(card.venueId) ?? "london";
}

/** Recheck the current cards before leaving chat. A withdrawn pub never stays in a draft. */
export function sharedRoute(cards: readonly MessageVenueCard[], selected: readonly string[]) {
  if (!isPlanStopCount(selected.length) || new Set(selected).size !== selected.length) return null;
  const available = new Map(cards.map(card => [card.venueId, card]));
  const first = available.get(selected[0]!);
  const cityId = first && groupStopCity(first);
  if (!cityId) return null;
  const stops: { id: string; name: string }[] = [];
  for (const id of selected) {
    const card = available.get(id);
    if (!card || groupStopCity(card) !== cityId) return null;
    stops.push({ id, name: card.name });
  }
  return { cityId, stops };
}

export function pubChoice(card: MessageVenueCard) {
  const where = card.street || card.area;
  return where ? `${card.name} · ${where}` : card.name;
}

export function wherePoll(cards: readonly MessageVenueCard[]) {
  const labels = cards.map(pubChoice);
  const counts = new Map<string, number>();
  for (const label of labels) counts.set(label.toLowerCase(), (counts.get(label.toLowerCase()) ?? 0) + 1);
  const clear = labels.filter(label => label.length <= POLL_OPTION_MAX && counts.get(label.toLowerCase()) === 1);
  const options = cleanPollOptions(clear.slice(0, POLL_MAX_OPTIONS));
  return options ? { question: "Where shall we meet?", options } : null;
}

/** The reader chooses public place labels and optionally one built-in activity. */
export function groupPalPrompt(cards: readonly MessageVenueCard[], selected: readonly string[], activity?: Activity | null) {
  const route = sharedRoute(cards, selected);
  if (!route) return null;
  const byId = new Map(cards.map(card => [card.venueId, card]));
  const places = route.stops.map(stop => pubChoice(byId.get(stop.id)!));
  if (new Set(places.map(label => label.toLowerCase())).size !== places.length) return null;
  const idea = activity && activityPoll.options.includes(activity) ? `Our pick is ${activity}. ` : "";
  const ask = `Plan a night in ${CITIES[route.cityId].displayName}. ${places.join(" then ")}. ${idea}What’s on nearby and what do drinks cost?`;
  return ask.length <= PAL_ASK_LIMIT ? ask : null;
}
