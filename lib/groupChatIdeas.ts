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
const activityLabels: ReadonlySet<string> = new Set(activityPoll.options);

/** Words Pal already answers from its own records. */
const activityQuestion: Record<Activity, string> = {
  "Pub quiz": "Pub quiz",
  "Live music": "Live music",
  "Walk and a coffee": "Where can we walk for coffee",
  "Dinner": "Where can we get dinner",
  "Alcohol-free evening": "Which pubs serve alcohol-free drinks",
};

/** Only the latest unedited activity ballot counts. Do not carry a chat label into Pal. */
export function pollActivity(polls: readonly MessageDTO[]): { pollId: string; activity: Activity } | null {
  for (const { id, attachment } of polls) {
    if (attachment?.kind !== "poll") continue;
    const { question, options, totalVotes } = attachment.poll;
    const edited = question !== activityPoll.question;
    if (edited && !options.some(option => activityLabels.has(option.label))) continue;
    if (edited || options.length !== activityPoll.options.length ||
        options.some(({ index, label, votes }, i) => index !== i || label !== activityPoll.options[i] ||
          !Number.isSafeInteger(votes) || votes < 0) ||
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

export function wherePoll(cards: readonly MessageVenueCard[]) {
  const labels = cards.map(pubChoice);
  const counts = new Map<string, number>();
  for (const label of labels) counts.set(label.toLowerCase(), (counts.get(label.toLowerCase()) ?? 0) + 1);
  const clear = labels.filter(label => label.length <= POLL_OPTION_MAX && counts.get(label.toLowerCase()) === 1);
  const options = cleanPollOptions(clear.slice(0, POLL_MAX_OPTIONS));
  return options ? { question: "Where shall we meet?", options } : null;
}

/** `pubs` are the choices the chat filled in. The person wrote everything else. */
export type PollDraft = { poll: MessagePollWrite; pubs: readonly string[] };

/** A withdrawn pub leaves the unsent poll. A choice the person wrote or changed stays. */
export function currentPoll({ poll, pubs }: PollDraft, cards: readonly MessageVenueCard[]): MessagePollWrite {
  const shared = new Set(cards.map(pubChoice));
  const options = poll.options.filter(option => !pubs.includes(option) || shared.has(option));
  while (options.length < POLL_MIN_OPTIONS) options.push("");
  return { ...poll, options };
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
