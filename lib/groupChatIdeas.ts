import { CITIES } from "@/lib/cities";
import { cityIdFromVenueId, isNationalBaseVenueId } from "@/lib/cityVenueIds";
import { visibleShare } from "@/lib/groupPicks";
import type { MessageVenueCard } from "@/lib/messageAttachments";
import { cleanPollOptions, POLL_MAX_OPTIONS, POLL_MIN_OPTIONS, POLL_OPTION_MAX, type MessagePollWrite } from "@/lib/messagePoll";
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

/** Words Pal already answers from its own records. */
const activityQuestion: Record<Activity, string> = {
  "Pub quiz": "Pub quiz",
  "Live music": "Live music",
  "Walk and a coffee": "Where can we walk for coffee",
  "Dinner": "Where can we get dinner",
  "Alcohol-free evening": "Which pubs serve alcohol-free drinks",
};

/** Only the latest activity ballot counts, and only unedited. A ballot that shares neither its question nor its choices is another poll. Do not carry a chat label into Pal. */
export function pollActivity(polls: readonly MessageDTO[]): { pollId: string; activity: Activity } | null {
  for (const { id, attachment } of polls) {
    if (attachment?.kind !== "poll") continue;
    const { question, options, totalVotes } = attachment.poll;
    const asked = question === activityPoll.question;
    const offered = options.length === activityPoll.options.length &&
      options.every(({ label }, i) => label === activityPoll.options[i]);
    if (!asked && !offered) continue;
    if (!asked || !offered || options.some(({ index, votes }, i) => index !== i || !Number.isSafeInteger(votes) || votes < 0) ||
        options.reduce((sum, option) => sum + option.votes, 0) !== totalVotes) return null;
    const best = Math.max(...options.map(option => option.votes));
    const winners = options.filter(option => option.votes === best);
    const activity = best >= 2 && winners.length === 1 && activityPoll.options[winners[0]!.index];
    return activity ? { pollId: id, activity } : null;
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

/** Leaves out pubs that our records cannot tell apart by name and place. Each still has its own card. */
export function distinctPubs(cards: readonly MessageVenueCard[]) {
  const label = (card: MessageVenueCard) => pubChoice(card).toLowerCase();
  return cards.filter(card => !cards.some(other => other !== card && label(other) === label(card)));
}

const clearPubIds = (cards: readonly MessageVenueCard[]) => new Set(distinctPubs(cards).map(card => card.venueId));

/** `pubs` holds the venue id behind each option the chat filled in. An option the person wrote has none. */
export type PollDraft = MessagePollWrite & { pubs: readonly (string | undefined)[] };

/** `shared` is every pub in the chat, because the whole chat reads the poll. */
export function wherePoll(cards: readonly MessageVenueCard[], shared: readonly MessageVenueCard[]): PollDraft | null {
  const known = clearPubIds(shared);
  const clear = cards.filter(card => known.has(card.venueId) && pubChoice(card).length <= POLL_OPTION_MAX).slice(0, POLL_MAX_OPTIONS);
  const options = clear.map(pubChoice);
  return cleanPollOptions(options) ? { question: "Where shall we meet?", options, pubs: clear.map(card => card.venueId) } : null;
}

/** A change to an option makes it the person's own. */
export function editPoll(draft: PollDraft, next: MessagePollWrite): PollDraft {
  return { ...next, pubs: next.options.map((option, i) => option === draft.options[i] ? draft.pubs[i] : undefined) };
}

/** A withdrawn pub, or one that a new share made ambiguous, leaves the unsent poll. A choice the person wrote or changed stays. */
export function currentPoll({ question, options, pubs }: PollDraft, cards: readonly MessageVenueCard[]): PollDraft {
  const shared = clearPubIds(cards);
  const stays = pubs.map(id => !id || shared.has(id));
  const left = options.filter((_, i) => stays[i]);
  while (left.length < POLL_MIN_OPTIONS) left.push("");
  return { question, options: left, pubs: pubs.filter((_, i) => stays[i]) };
}

/** London areas where the coffee search has an answer. It knows neither the City of London nor Lambeth. */
export const COFFEE_AREAS: readonly string[] = ["Bexley", "Camden", "Greenwich", "Hackney", "Hillingdon", "Hounslow",
  "Islington", "Lewisham", "Redbridge", "Southwark", "Sutton", "Westminster"];

/** Pal reads the activity from the words, so a pub's name stays out: The Rugby Tavern is not sport. */
export function groupPalPrompt(cards: readonly MessageVenueCard[], selected: readonly string[], activity?: Activity) {
  const route = sharedRoute(cards, selected);
  if (!route) return null;
  const coffee = activity === "Walk and a coffee";
  const city = CITIES[route.cityId].displayName;
  const area = route.cityId === "london" && selected.map(id => cards.find(card => card.venueId === id)!.area.trim())
    .find(name => coffee ? COFFEE_AREAS.includes(name) : name && name !== city);
  if (coffee && !area) return null;
  return `${activity ? activityQuestion[activity] : "What's on"} ${area ? `near ${area}` : `in ${city}`}?`;
}
