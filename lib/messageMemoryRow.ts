import type { MessageAttachmentKind, MessageAttachmentWrite } from "@/lib/messageAttachments";

export type MemoryMessage = {
  id: string;
  conversationId: string;
  senderHandle: string;
  body: string;
  createdAt: string;
  visibilitySequence: number;
  readAt: string | null;
  flaggedAt: string | null;
  flaggedBy: string | null;
  attachmentKind: MessageAttachmentKind | null;
  attachmentObjectKey: string | null;
  attachmentWidth: number | null;
  attachmentHeight: number | null;
  attachmentVenueId: string | null;
  attachmentContactHandle: string | null;
  attachmentPlanId: string | null;
  attachmentPollQuestion: string | null;
  attachmentPollOptions: string[] | null;
  /** voter handle → option index. One person is one vote, so it is a map. */
  pollVotes: Map<string, number>;
  /** The sender's own id for the attempt that wrote this row, when it sent one. */
  clientMessageId: string | null;
  unsentAt: string | null;
  groupEvent?: true;
};

export function buildMemoryMessage(
  message: Pick<MemoryMessage, "id" | "conversationId" | "senderHandle" | "body" | "createdAt" | "visibilitySequence" | "clientMessageId">,
  attachment?: MessageAttachmentWrite,
  groupEvent?: true,
): MemoryMessage {
  return {
    ...message,
    readAt: null,
    flaggedAt: null,
    flaggedBy: null,
    attachmentKind: attachment?.kind ?? null,
    attachmentObjectKey: attachment?.kind === "photo" ? attachment.objectKey : null,
    attachmentWidth: attachment?.kind === "photo" ? attachment.width : null,
    attachmentHeight: attachment?.kind === "photo" ? attachment.height : null,
    attachmentVenueId: attachment?.kind === "venue" ? attachment.venueId : null,
    attachmentContactHandle: attachment?.kind === "contact" ? attachment.handle : null,
    attachmentPlanId: attachment?.kind === "event" ? attachment.planId : null,
    attachmentPollQuestion: attachment?.kind === "poll" ? attachment.question : null,
    attachmentPollOptions: attachment?.kind === "poll" ? [...attachment.options] : null,
    pollVotes: new Map<string, number>(),
    unsentAt: null,
    ...(groupEvent ? { groupEvent } : {}),
  };
}
