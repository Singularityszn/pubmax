import { isDeletedUserHandle } from "@/lib/deletedUser";
import { normalizeHandle } from "@/lib/handleNormalize";
import type { MessageEventCard, MessageVenueCard } from "@/lib/messageAttachments";
import type { ConversationDTO, MessageDTO } from "@/lib/messages";

type Choice = { chat: ConversationDTO; key: string };
type Picker =
  | { step: "loading" }
  | { step: "unavailable" }
  | { step: "choose"; groups: ConversationDTO[] }
  | ({ step: "confirm" | "sending" } & Choice)
  | ({ step: "retry"; message: string } & Choice);

type Action =
  | { type: "read" }
  | { type: "error" }
  | { type: "loaded"; groups: ConversationDTO[] }
  | { type: "pick"; id: string; key: string }
  | { type: "send" }
  | { type: "retry"; message: string };

export function groupPickStep(state: Picker, action: Action): Picker {
  switch (action.type) {
    case "read": return state.step === "sending" ? state : { step: "loading" };
    case "error": return state.step === "loading" ? { step: "unavailable" } : state;
    case "loaded": return state.step === "loading" ? { step: "choose", groups: action.groups } : state;
    case "pick": {
      const chat = state.step === "choose" && state.groups.find(group => group.id === action.id);
      return chat ? { step: "confirm", chat, key: action.key } : state;
    }
    case "send": return state.step === "confirm" || state.step === "retry" ? { ...state, step: "sending" } : state;
    case "retry": return state.step === "sending" ? { ...state, step: "retry", message: action.message } : state;
  }
}

type Pick = { card: MessageVenueCard; people: Set<string> };

export function visibleShare(conversationId: string, row: MessageDTO) {
  const sender = normalizeHandle(row.senderHandle);
  return row.conversationId === conversationId && !row.unsent && !row.flagged && !row.groupEvent &&
    sender && !isDeletedUserHandle(sender) ? sender : null;
}

// Only cards still visible to this member count. A share is not a visit.
export function groupPicks(conversationId: string, messages: readonly MessageDTO[]) {
  const places = new Map<string, Pick>();
  const nights = new Map<string, MessageEventCard>();
  for (let i = messages.length - 1; i >= 0; i--) {
    const row = messages[i]!;
    const sender = visibleShare(conversationId, row);
    if (!sender) continue;
    const item = row.attachment;
    if (item?.kind === "venue" && item.card) {
      const id = item.card.venueId;
      const pick = places.get(id) ?? { card: item.card, people: new Set<string>() };
      pick.people.add(sender);
      places.set(id, pick);
    } else if (item?.kind === "event" && item.card && item.card.planId === item.planId && !nights.has(item.planId)) {
      nights.set(item.planId, item.card);
    }
  }
  return {
    places: [...places.values()].sort((a, b) => b.people.size - a.people.size),
    nights: [...nights.values()],
  };
}
