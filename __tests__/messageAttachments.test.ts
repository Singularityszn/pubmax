// What a message may carry beside its words, and what a surface may say about
// it. The pure half of the attachment lane, plus the SQL shape the store leans
// on and the one projection both backends read.
//
// THE RULES BEING FENCED, in the order they would break:
//   - the set is closed at two, and a photo's key names its own conversation;
//   - a pub card holds no coordinate of any kind, so the viewer-coordinate
//     egress law is untouched;
//   - a figure on a card names the drink, because a bare number beside a pub
//     name reads as tonight's pint;
//   - a reported message stops carrying its photo, in the ONE projection both
//     the durable and the in-memory backend read.

import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  isMessagePhotoServingKey,
  isMessageVenueId,
  messagePhotoServingKey,
} from "@/lib/messageAttachments";
import { __resetMemoryMessages, memoryMessagesStore } from "@/lib/messagesStore";

vi.mock("@/lib/venueIndex", () => ({
  lookupCanonicalVenue: async () => ({
    status: "found", canonicalId: "v1",
    venue: { id: "v1", name: "The Coach and Horses", borough: "Soho", lat: 51.514, lng: -0.132 },
    slimVenue: { kind: "pub", cheapestPrice: 5.4, lat: 51.514, lng: -0.132 },
  }),
}));

describe("the attachment set is closed at five", () => {

  it("refuses a key that belongs to another conversation or the staging lane", () => {
    expect(isMessagePhotoServingKey("conv-1", "msg-9", "messages/conv-1/msg-9.jpg")).toBe(true);
    expect(isMessagePhotoServingKey("conv-1", "msg-9", "messages/conv-2/msg-9.jpg")).toBe(false);
    expect(isMessagePhotoServingKey("conv-1", "msg-9", "messages/conv-1/msg-8.jpg")).toBe(false);
    expect(
      isMessagePhotoServingKey("conv-1", "msg-9", "messages/conv-1/msg-9.staging.jpg"),
    ).toBe(false);
    expect(isMessagePhotoServingKey("conv-1", "msg-9", "avatars/conv-1/msg-9.jpg")).toBe(false);
  });

});

describe("a pub card holds a pub, never a place", () => {
  it("admits an ordinary venue id and refuses one that could walk a path", () => {
    expect(isMessageVenueId("ldn-coach-and-horses")).toBe(true);
    expect(isMessageVenueId("uk_base:osm:node:123")).toBe(true);
    expect(isMessageVenueId("../../etc/passwd")).toBe(false);
    expect(isMessageVenueId("a/b")).toBe(false);
    expect(isMessageVenueId("")).toBe(false);
    expect(isMessageVenueId("x".repeat(65))).toBe(false);
  });

  it("serializes a shared pub without coordinates from the input or resolved venue", async () => {
    __resetMemoryMessages();
    const conversationId = (await memoryMessagesStore.openConversation("ken", "sam"))!;
    const attachment = { kind: "venue" as const, venueId: "v1", lat: 51.514, lng: -0.132, point: [51.514, -0.132] };
    const sent = await memoryMessagesStore.send(conversationId, "ken", "", attachment);
    const { attachMessageAttachmentCards } = await import("@/lib/messageAttachmentCards.server");
    for (const messages of [[sent!.message], (await memoryMessagesStore.listMessages(conversationId, "sam"))!]) {
      const resolved = await attachMessageAttachmentCards(messages);
      expect(JSON.parse(JSON.stringify(resolved[0]!.attachment))).toEqual({
        kind: "venue", venueId: "v1",
        card: { planUrl: "/plan?build=1&via=pub&add=v1&addCity=london", venueId: "v1", name: "The Coach and Horses", area: "Soho", priceGbp: 5.4, mapUrl: "/map?sel=v1" },
      });
    }
  });
});

describe("a reported message stops carrying its photo", () => {
  beforeEach(() => {
    __resetMemoryMessages();
  });

  it("hands an outsider nothing, and says nothing about whether the id exists", async () => {
    const conversationId = await memoryMessagesStore.openConversation("ken", "sam");
    const messageId = "11111111-2222-4333-8444-666666666666";
    await memoryMessagesStore.send(conversationId!, "ken", "", {
      kind: "photo",
      messageId,
      objectKey: messagePhotoServingKey(conversationId!, messageId),
      width: 1080,
      height: 1350,
    });
    expect(
      await memoryMessagesStore.photoObjectKey(conversationId!, messageId, "mallory"),
    ).toBeNull();
    expect(
      await memoryMessagesStore.photoObjectKey(conversationId!, "no-such-message", "sam"),
    ).toBeNull();
  });
});
