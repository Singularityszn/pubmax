import { describe, expect, it } from "vitest";
import { transitionComposerActivity, type ComposerActivity } from "@/lib/messageComposer";
import { rememberMessagePhotos, readMessagePhotoRecovery } from "@/lib/messagePhotoRecovery";

import {
  messageSendPayload,
  retainedMessageSendKey,
  type MessageSendAttempt,
} from "@/lib/messageSendAttempt";

describe("photo preparation and sending scope", () => {
  it("keeps recovery private to its account and removes it when that account ends", () => {
    const signal = new AbortController();
    const value = { photos: [{ file: new File(["photo"], "photo.jpg"), width: 1200, height: 800 }], body: "caption", attempt: null, failure: null };
    rememberMessagePhotos("alice:1:c1", value, signal.signal);
    expect(readMessagePhotoRecovery("bob:2:c1")).toBeNull();
    expect(readMessagePhotoRecovery("alice:1:c1")).toBe(value);
    rememberMessagePhotos("alice:1:c1", value, signal.signal);
    signal.abort();
    expect(readMessagePhotoRecovery("alice:1:c1")).toBeNull();
  });
  it("keeps a failed send visible when its operation finishes and ignores the old reader", () => {
    let state: ComposerActivity = { phase: "ready", scope: "account-a:thread" };
    state = transitionComposerActivity(state, { type: "prepare", scope: state.scope, total: 1 });
    expect(transitionComposerActivity(state, { type: "send", scope: state.scope })).toBe(state);
    state = transitionComposerActivity(state, { type: "finish", scope: state.scope });
    state = transitionComposerActivity(state, { type: "send", scope: state.scope });
    state = transitionComposerActivity(state, { type: "fail", scope: state.scope, message: "Interrupted" });
    expect(transitionComposerActivity(state, { type: "finish", scope: state.scope })).toBe(state);
    const next = transitionComposerActivity(state, { type: "reset", scope: "account-b:thread" });
    expect(transitionComposerActivity(next, { type: "fail", scope: state.scope, message: "Old reader" })).toBe(next);
    expect(next.phase).toBe("ready");
  });
});

const draft: Parameters<typeof messageSendPayload>[0] = {
  conversationId: "conversation-a",
  senderId: "account-a",
  handle: "alice",
  body: "Meet here",
  attachment: null,
};

function failedAttempt(
  input = draft,
  photo: Uint8Array | null = null,
): MessageSendAttempt {
  return { key: "failed-send", payload: messageSendPayload(input).payload, photo };
}

describe("message send attempt keys", () => {
  it("retains a failed text send and requests a new key without an attempt", () => {
    const previous = failedAttempt();
    expect(retainedMessageSendKey(previous, messageSendPayload({ ...draft }).payload, null)).toBe(previous.key);
    expect(retainedMessageSendKey(null, previous.payload, null)).toBeNull();
  });

  it.each([
    { conversationId: "conversation-b" },
    { senderId: "account-b" },
    { handle: "bob" },
    { body: "Meet elsewhere" },
  ])("requests a new key when the send scope or text changes: %j", (change) => {
    expect(retainedMessageSendKey(failedAttempt(), messageSendPayload({ ...draft, ...change }).payload, null)).toBeNull();
  });

  it("retains identical photo content and rotates for changed content or media type", () => {
    const photoDraft = { ...draft, attachment: { kind: "photo" as const, file: { type: "image/jpeg" } } };
    const previous = failedAttempt(photoDraft, new Uint8Array([1, 2, 3]));
    expect(retainedMessageSendKey(previous, previous.payload, new Uint8Array([1, 2, 3]))).toBe(previous.key);
    expect(retainedMessageSendKey(previous, previous.payload, new Uint8Array([1, 2, 4]))).toBeNull();
    expect(retainedMessageSendKey(previous, previous.payload, new Uint8Array([1, 2]))).toBeNull();
    expect(retainedMessageSendKey(previous, previous.payload, null)).toBeNull();
    const changedType = messageSendPayload({ ...draft, attachment: { kind: "photo", file: { type: "image/png" } } });
    expect(retainedMessageSendKey(previous, changedType.payload, previous.photo)).toBeNull();
    const textAttempt = failedAttempt();
    expect(retainedMessageSendKey(textAttempt, textAttempt.payload, new Uint8Array())).toBeNull();
  });
});
