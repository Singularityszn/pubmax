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

/** Pal reads the activity from the words, so a pub's name stays out: The Rugby Tavern is not sport. */
export function groupPalPrompt(cards: readonly MessageVenueCard[], selected: readonly string[]) {
  const route = sharedRoute(cards, selected);
  if (!route) return null;
  const city = CITIES[route.cityId].displayName;
  const area = route.cityId === "london" && selected.map(id => cards.find(card => card.venueId === id)!.area.trim())
    .find(name => name && name !== city);
  return `What's on ${area ? `near ${area}` : `in ${city}`}?`;
}
