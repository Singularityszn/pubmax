// The messaging wave through its REAL doors: opening a group, leaving one,
// sending each new attachment kind, answering a poll, unsending a message and
// deleting a chat.
//
// The store's own rules are pinned in messageGroupThreads / messagePolls /
// messageAttachmentKinds. What is pinned HERE is the part only a route can
// answer: which refusal a caller gets, in which order the gates run, and that
// every member of a group ends up on the signal the send fires.

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/serverEnv", () => ({ assertServerEnv: () => {} }));

vi.mock("@/lib/supabase", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/supabase")>();
  return { ...actual, isSupabaseConfigured: () => false, requiresSupabaseStore: () => false };
});

const limitState = vi.hoisted(() => ({ limited: false }));
vi.mock("@/lib/pintDrops", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/pintDrops")>();
  return { ...actual, isLimited: async () => limitState.limited };
});

const authState = vi.hoisted(() => ({ userId: null as string | null }));
vi.mock("@/lib/authServer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/authServer")>();
  return { ...actual, callerUserId: async () => authState.userId };
});

// Every signal the send path fires, so the topics a group names can be read.
const signals = vi.hoisted(() => ({ sent: [] as Array<{ id: string; handles: string[] }> }));
vi.mock("@/lib/messagesBroadcast.server", () => ({
  broadcastMessageSent: async (id: string, handles: readonly string[]) => {
    signals.sent.push({ id, handles: [...handles] });
    return true;
  },
  broadcastMessagesRead: async () => true,
  deferMessagesSignal: (run: () => Promise<unknown>) => {
    void run();
  },
}));

import { POST as POST_INBOX, GET as GET_INBOX } from "@/app/api/messages/route";
import { GET as GET_THREAD, POST as POST_THREAD } from "@/app/api/messages/[id]/route";
import { GROUP_LEFT_LINE } from "@/lib/messageGroupThread";
import { MESSAGE_UNSENT_LINE } from "@/lib/messageRemovals";
import { __resetMemoryMessages, memoryMessagesStore } from "@/lib/messagesStore";
import { __resetPintDrops } from "@/lib/pintDrops";
import { __resetMemoryProfiles, __seedMemoryOwnedProfile } from "@/lib/profileStore";
// Messaging asks the one adult gate, so every seeded account has answered it.
import { memoryAdultSelfAssertionStore } from "@/lib/adultSelfAssertionStore";
import { treatEveryoneAsMates } from "@/__tests__/helpers/messageMates";

const BASE = "http://localhost/api/messages";
const PLAN_ID = "3f1d1ad0-1111-4111-8111-111111111111";

function asUser(userId: string): void {
  authState.userId = userId;
}

function postInbox(body: unknown): Promise<Response> {
  return POST_INBOX(
    new Request(BASE, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

async function postThread(id: string, body: unknown): Promise<Response> {
  if (body && typeof body === "object" && "action" in body && body.action === "delete" && !("throughMessageId" in body) && "handle" in body && typeof body.handle === "string") {
    const rows = await memoryMessagesStore.listMessages(id, body.handle, { recordRead: true });
    body = { ...body, throughMessageId: rows?.at(-1)?.id ?? null };
  }
  return POST_THREAD(
    new Request(`${BASE}/${id}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) },
  );
}

function getThread(id: string, handle: string): Promise<Response> {
  return GET_THREAD(new Request(`${BASE}/${id}?handle=${handle}`), {
    params: Promise.resolve({ id }),
  });
}

async function openGroup(
  participants: string[],
  title?: string,
): Promise<Response> {
  asUser("user-ken");
  return postInbox({ action: "open-group", handle: "ken", participants, ...(title ? { title } : {}) });
}

beforeEach(() => {
  treatEveryoneAsMates();
  __resetMemoryMessages();
  __resetMemoryProfiles();
  __resetPintDrops();
  limitState.limited = false;
  signals.sent = [];
  for (const [handle, userId] of [
    ["ken", "user-ken"],
    ["sam", "user-sam"],
    ["jen", "user-jen"],
    ["ali", "user-ali"],
  ] as const) {
    __seedMemoryOwnedProfile(handle, userId); void memoryAdultSelfAssertionStore.record(userId);
  }
});

describe("opening a group", () => {
  it("mints one and puts it in every member's inbox", async () => {
    const res = await openGroup(["sam", "jen"], "Friday session");
    expect(res.status).toBe(201);
    const body = (await res.json()) as { conversationId: string; members: string[] };
    expect(body.members).toEqual(["ken", "sam", "jen"]);

    asUser("user-jen");
    const inbox = await GET_INBOX(new Request(`${BASE}?handle=jen`));
    const listed = (await inbox.json()) as {
      conversations: Array<{ id: string; kind?: string; title?: string }>;
    };
    expect(listed.conversations[0]).toMatchObject({
      id: body.conversationId,
      kind: "group",
      title: "Friday session",
    });
  });

  it("refuses a list the caps would not admit, before a row is written", async () => {
    const small = await openGroup(["sam"]);
    expect(small.status).toBe(400);
    expect(((await small.json()) as { error: string }).error).toMatch(/at least three/i);
  });

  it("refuses a handle nobody holds, not just the first one", async () => {
    const res = await openGroup(["sam", "nobody"]);
    expect(res.status).toBe(404);
    // A group minted around a fabricated handle would name that person for ever.
    asUser("user-ken");
    const inbox = await GET_INBOX(new Request(`${BASE}?handle=ken`));
    expect(((await inbox.json()) as { conversations: unknown[] }).conversations).toHaveLength(0);
  });

  it("refuses an unsigned caller", async () => {
    authState.userId = null;
    const res = await postInbox({
      action: "open-group",
      handle: "ken",
      participants: ["sam", "jen"],
    });
    expect(res.status).toBe(401);
  });
});

describe("a group thread carries every member on its signal", () => {
  it("names one topic per participant on a send", async () => {
    const opened = await openGroup(["sam", "jen"]);
    const { conversationId } = (await opened.json()) as { conversationId: string };
    asUser("user-jen");
    const sent = await postThread(conversationId, {
      action: "send",
      handle: "jen",
      body: "we on?",
    });
    expect(sent.status).toBe(201);
    expect(signals.sent.at(-1)?.handles.sort()).toEqual(["jen", "ken", "sam"]);
  });

  it("names the thread in the read, so a header can call it something", async () => {
    const opened = await openGroup(["sam", "jen"], "Friday");
    const { conversationId } = (await opened.json()) as { conversationId: string };
    asUser("user-sam");
    const read = await getThread(conversationId, "sam");
    const body = (await read.json()) as {
      conversation?: { kind: string; members: string[]; title?: string };
    };
    expect(body.conversation).toEqual({
      id: conversationId,
      kind: "group",
      members: ["ken", "sam", "jen"],
      title: "Friday",
    });
  });

  it("refuses a stranger the thread, exactly as a DM does", async () => {
    const opened = await openGroup(["sam", "jen"]);
    const { conversationId } = (await opened.json()) as { conversationId: string };
    __seedMemoryOwnedProfile("mallory", "user-mal"); void memoryAdultSelfAssertionStore.record("user-mal");
    asUser("user-mal");
    const read = await getThread(conversationId, "mallory");
    expect(read.status).toBe(404);
  });
});

describe("leaving a group", () => {
  it("lets any member out, even when two are left behind", async () => {
    const opened = await openGroup(["sam", "jen"]);
    const { conversationId } = (await opened.json()) as { conversationId: string };

    asUser("user-jen");
    const left = await postThread(conversationId, { action: "leave", handle: "jen" });
    expect(left.status).toBe(200);
    expect(((await left.json()) as { line: string }).line).toBe(GROUP_LEFT_LINE);
    // The way in is gone; the words stay.
    expect((await getThread(conversationId, "jen")).status).toBe(404);

    asUser("user-ken");
    const read = await getThread(conversationId, "ken");
    expect(read.status).toBe(200);
    const body = (await read.json()) as { conversation?: { members: string[] } };
    expect(body.conversation?.members).toEqual(["ken", "sam"]);
  });

  it("answers a second leave the way it answered the first", async () => {
    const opened = await openGroup(["sam", "jen"]);
    const { conversationId } = (await opened.json()) as { conversationId: string };
    asUser("user-jen");
    expect((await postThread(conversationId, { action: "leave", handle: "jen" })).status).toBe(200);
    expect((await postThread(conversationId, { action: "leave", handle: "jen" })).status).toBe(200);
  });

  it("refuses a stranger the way it refuses an unknown thread", async () => {
    const opened = await openGroup(["sam", "jen"]);
    const { conversationId } = (await opened.json()) as { conversationId: string };
    __seedMemoryOwnedProfile("mallory", "user-mal"); void memoryAdultSelfAssertionStore.record("user-mal");
    asUser("user-mal");
    const res = await postThread(conversationId, { action: "leave", handle: "mallory" });
    expect(res.status).toBe(404);
  });

  it("refuses to let anybody leave a DIRECT conversation", async () => {
    asUser("user-ken");
    const opened = await postInbox({ action: "open", handle: "ken", other: "sam" });
    const { conversationId } = (await opened.json()) as { conversationId: string };
    const res = await postThread(conversationId, { action: "leave", handle: "ken" });
    expect(res.status).toBe(404);
  });
});

type ThreadMessage = {
  id: string;
  senderHandle: string;
  body: string;
  unsent?: boolean;
  read: boolean;
  attachment?: unknown;
};

async function readMessages(id: string, handle: string): Promise<ThreadMessage[]> {
  asUser(`user-${handle}`);
  const res = await getThread(id, handle);
  expect(res.status).toBe(200);
  return ((await res.json()) as { messages: ThreadMessage[] }).messages;
}

async function readInbox(handle: string): Promise<
  Array<{ id: string; lastBody?: string; unread?: number }>
> {
  asUser(`user-${handle}`);
  const res = await GET_INBOX(new Request(`${BASE}?handle=${handle}`));
  return ((await res.json()) as {
    conversations: Array<{ id: string; lastBody?: string; unread?: number }>;
  }).conversations;
}

async function sendAs(id: string, handle: string, body: Record<string, unknown>): Promise<string> {
  asUser(`user-${handle}`);
  const res = await postThread(id, { action: "send", handle, ...body });
  expect(res.status).toBe(201);
  return ((await res.json()) as { message: { id: string } }).message.id;
}

describe("unsending a message", () => {
  it("removes it for everyone and leaves one line in its place", async () => {
    const opened = await openGroup(["sam", "jen"]);
    const { conversationId } = (await opened.json()) as { conversationId: string };
    await sendAs(conversationId, "sam", { body: "who's in?" });
    const messageId = await sendAs(conversationId, "ken", { body: "meet at the Harp at 8" });
    signals.sent = [];

    asUser("user-ken");
    const res = await postThread(conversationId, { action: "unsend", handle: "ken", messageId });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ unsent: true, messageId });

    for (const reader of ["ken", "sam", "jen"]) {
      const unsent = (await readMessages(conversationId, reader)).find((m) => m.id === messageId);
      expect(unsent, reader).toMatchObject({ unsent: true, body: "", senderHandle: "ken" });
      expect(unsent?.attachment, reader).toBeUndefined();
    }
    const row = (await readInbox("jen")).find((c) => c.id === conversationId);
    expect(row?.lastBody).toBe(MESSAGE_UNSENT_LINE);
    // Every open thread and inbox is told, so the words go from every screen.
    expect(signals.sent.at(-1)?.handles.sort()).toEqual(["jen", "ken", "sam"]);
  });

  it("refuses anybody but the sender, with the answer an outsider gets", async () => {
    const opened = await openGroup(["sam", "jen"]);
    const { conversationId } = (await opened.json()) as { conversationId: string };
    const messageId = await sendAs(conversationId, "ken", { body: "first round's mine" });

    asUser("user-sam");
    const theirs = await postThread(conversationId, { action: "unsend", handle: "sam", messageId });
    expect(theirs.status).toBe(404);

    __seedMemoryOwnedProfile("mallory", "user-mal"); void memoryAdultSelfAssertionStore.record("user-mal");
    asUser("user-mal");
    const stranger = await postThread(conversationId, {
      action: "unsend",
      handle: "mallory",
      messageId,
    });
    expect(stranger.status).toBe(404);

    asUser("user-ken");
    const unknown = await postThread(conversationId, {
      action: "unsend",
      handle: "ken",
      messageId: "m999",
    });
    expect(unknown.status).toBe(404);

    const kept = (await readMessages(conversationId, "sam")).find((m) => m.id === messageId);
    expect(kept).toMatchObject({ body: "first round's mine" });
    expect(kept?.unsent).toBeUndefined();
  });

  it("answers a second unsend the way it answered the first", async () => {
    asUser("user-ken");
    const opened = await postInbox({ action: "open", handle: "ken", other: "sam" });
    const { conversationId } = (await opened.json()) as { conversationId: string };
    const messageId = await sendAs(conversationId, "ken", { body: "oops" });
    asUser("user-ken");
    const first = await postThread(conversationId, { action: "unsend", handle: "ken", messageId });
    const second = await postThread(conversationId, { action: "unsend", handle: "ken", messageId });
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
  });

  it("takes a poll's ballot and every answer with it", async () => {
    asUser("user-ken");
    const opened = await postInbox({ action: "open", handle: "ken", other: "sam" });
    const { conversationId } = (await opened.json()) as { conversationId: string };
    const messageId = await sendAs(conversationId, "ken", {
      body: "",
      poll: { question: "Where first?", options: ["The Harp", "The Blackfriar"] },
    });
    asUser("user-sam");
    await postThread(conversationId, { action: "vote", handle: "sam", messageId, optionIndex: 0 });

    asUser("user-ken");
    await postThread(conversationId, { action: "unsend", handle: "ken", messageId });

    const read = await readMessages(conversationId, "sam");
    expect(JSON.stringify(read)).not.toContain("The Harp");
    asUser("user-sam");
    const vote = await postThread(conversationId, {
      action: "vote",
      handle: "sam",
      messageId,
      optionIndex: 1,
    });
    expect(vote.status).toBe(404);
  });

  it("takes a write budget like every other write", async () => {
    asUser("user-ken");
    const opened = await postInbox({ action: "open", handle: "ken", other: "sam" });
    const { conversationId } = (await opened.json()) as { conversationId: string };
    const messageId = await sendAs(conversationId, "ken", { body: "oops" });
    limitState.limited = true;
    asUser("user-ken");
    const res = await postThread(conversationId, { action: "unsend", handle: "ken", messageId });
    expect(res.status).toBe(429);
  });
});

async function openDirect(): Promise<string> {
  asUser("user-ken");
  const opened = await postInbox({ action: "open", handle: "ken", other: "sam" });
  return ((await opened.json()) as { conversationId: string }).conversationId;
}

describe("deleting a chat", () => {
  it("takes it out of the deleter's inbox and nobody else's", async () => {
    const id = await openDirect();
    await sendAs(id, "ken", { body: "pint?" });
    await sendAs(id, "sam", { body: "go on then" });

    asUser("user-ken");
    const res = await postThread(id, { action: "delete", handle: "ken" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ deleted: true });

    expect((await readInbox("ken")).map((c) => c.id)).not.toContain(id);
    expect(await readMessages(id, "ken")).toEqual([]);
    expect((await readInbox("sam")).map((c) => c.id)).toContain(id);
    expect((await readMessages(id, "sam")).map((m) => m.body)).toEqual(["pint?", "go on then"]);
  });

  it("comes back with only what was said after the delete", async () => {
    const id = await openDirect();
    await sendAs(id, "sam", { body: "still on for tonight?" });
    asUser("user-ken");
    await postThread(id, { action: "delete", handle: "ken" });

    await sendAs(id, "sam", { body: "hello?" });
    const row = (await readInbox("ken")).find((c) => c.id === id);
    expect(row).toMatchObject({ lastBody: "hello?", unread: 1 });
    expect((await readMessages(id, "ken")).map((m) => m.body)).toEqual(["hello?"]);
  });

  it("clears a group for one member and keeps them in it", async () => {
    const opened = await openGroup(["sam", "jen"], "Friday");
    const { conversationId } = (await opened.json()) as { conversationId: string };
    await sendAs(conversationId, "sam", { body: "who's in?" });

    asUser("user-jen");
    expect((await postThread(conversationId, { action: "delete", handle: "jen" })).status).toBe(200);
    expect((await readInbox("jen")).map((c) => c.id)).not.toContain(conversationId);
    expect((await readInbox("ken")).map((c) => c.id)).toContain(conversationId);

    await sendAs(conversationId, "ken", { body: "me" });
    expect((await readMessages(conversationId, "jen")).map((m) => m.body)).toEqual(["me"]);
  });

  it("refuses a stranger the way it refuses an unknown thread", async () => {
    const id = await openDirect();
    __seedMemoryOwnedProfile("mallory", "user-mal"); void memoryAdultSelfAssertionStore.record("user-mal");
    asUser("user-mal");
    expect((await postThread(id, { action: "delete", handle: "mallory" })).status).toBe(404);
    expect((await postThread("c999", { action: "delete", handle: "mallory" })).status).toBe(404);
  });

  it("answers a second delete the way it answered the first", async () => {
    const id = await openDirect();
    asUser("user-ken");
    expect((await postThread(id, { action: "delete", handle: "ken" })).status).toBe(200);
    expect((await postThread(id, { action: "delete", handle: "ken" })).status).toBe(200);
  });

  it("takes a write budget like every other write", async () => {
    const id = await openDirect();
    limitState.limited = true;
    asUser("user-ken");
    expect((await postThread(id, { action: "delete", handle: "ken" })).status).toBe(429);
  });
});

describe("the three new attachment kinds, through the send door", () => {
  const openDirect = async (): Promise<string> => {
    asUser("user-ken");
    const opened = await postInbox({ action: "open", handle: "ken", other: "sam" });
    return ((await opened.json()) as { conversationId: string }).conversationId;
  };

  it("stores a contact as a handle and reads back a card", async () => {
    const id = await openDirect();
    const sent = await postThread(id, {
      action: "send",
      handle: "ken",
      body: "",
      contactHandle: "@Jen",
    });
    expect(sent.status).toBe(201);
    const body = (await sent.json()) as { message: { attachment: Record<string, unknown> } };
    expect(body.message.attachment).toMatchObject({ kind: "contact", handle: "jen" });
    expect(body.message.attachment.card).toMatchObject({ handle: "jen", profileUrl: "/u/jen" });
  });

  it("stores a plan as an id, and refuses anything that is not one", async () => {
    const id = await openDirect();
    const good = await postThread(id, {
      action: "send",
      handle: "ken",
      body: "",
      planId: PLAN_ID,
    });
    expect(good.status).toBe(201);
    const bad = await postThread(id, {
      action: "send",
      handle: "ken",
      body: "",
      planId: "plan-1",
    });
    expect(bad.status).toBe(400);
  });

  it("refuses a poll that is not a ballot", async () => {
    const id = await openDirect();
    for (const poll of [
      { question: "", options: ["a", "b"] },
      { question: "Where?", options: ["only one"] },
      { question: "Where?", options: ["same", "SAME"] },
      { question: "Where?", options: ["a", "b", "c", "d", "e", "f", "g"] },
    ]) {
      const res = await postThread(id, { action: "send", handle: "ken", body: "", poll });
      expect(res.status, JSON.stringify(poll)).toBe(400);
    }
  });

  it("refuses TWO attachments at once rather than picking one", async () => {
    const id = await openDirect();
    const res = await postThread(id, {
      action: "send",
      handle: "ken",
      body: "",
      contactHandle: "jen",
      planId: PLAN_ID,
    });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toMatch(/one attachment/i);
  });

  it("answers a poll, and refuses an option the ballot does not carry", async () => {
    const id = await openDirect();
    const sent = await postThread(id, {
      action: "send",
      handle: "ken",
      body: "",
      poll: { question: "Where first?", options: ["The Harp", "The Blackfriar"] },
    });
    const { message } = (await sent.json()) as { message: { id: string } };

    asUser("user-sam");
    const voted = await postThread(id, {
      action: "vote",
      handle: "sam",
      messageId: message.id,
      optionIndex: 1,
    });
    expect(voted.status).toBe(200);
    const body = (await voted.json()) as {
      poll: { totalVotes: number; viewerOptionIndex: number | null };
    };
    expect(body.poll.totalVotes).toBe(1);
    expect(body.poll.viewerOptionIndex).toBe(1);

    const outside = await postThread(id, {
      action: "vote",
      handle: "sam",
      messageId: message.id,
      optionIndex: 9,
    });
    expect(outside.status).toBe(404);
  });

  it("never names a voter back to the thread", async () => {
    const id = await openDirect();
    const sent = await postThread(id, {
      action: "send",
      handle: "ken",
      body: "",
      poll: { question: "Where first?", options: ["The Harp", "The Blackfriar"] },
    });
    const { message } = (await sent.json()) as { message: { id: string } };
    asUser("user-sam");
    await postThread(id, {
      action: "vote",
      handle: "sam",
      messageId: message.id,
      optionIndex: 0,
    });
    asUser("user-ken");
    const read = await getThread(id, "ken");
    const body = (await read.json()) as {
      messages: Array<{ attachment?: unknown }>;
    };
    const attachment = JSON.stringify(body.messages[0]?.attachment);
    expect(attachment).toContain("The Harp");
    // The count crosses; the person who cast it does not, even to the author.
    // `conversation.members` names the thread's own people and is a different
    // fact: it says who can read the poll, never who answered it.
    expect(attachment).toContain('"totalVotes":1');
    expect(attachment).toContain('"viewerOptionIndex":null');
    expect(attachment).not.toContain("sam");
    expect(attachment).not.toContain("voter");
  });
});

it.each(["direct", "group"] as const)("marks only restored %s history as read for the deleter", async (kind) => {
  const id = kind === "direct"
    ? await openDirect()
    : ((await (await openGroup(["sam", "jen"])).json()) as { conversationId: string }).conversationId;
  await sendAs(id, "sam", { body: "before deletion" });
  asUser("user-ken");
  await postThread(id, { action: "delete", handle: "ken" });
  await sendAs(id, "sam", { body: "after deletion" });
  await readMessages(id, "ken");
  const senderView = await readMessages(id, "sam");
  // In a group a reader moves only their own seat, so the sender's rows never
  // say that one member read them.
  expect(senderView.map((message) => ({ body: message.body, read: message.read }))).toEqual([
    { body: "before deletion", read: false },
    { body: "after deletion", read: kind === "direct" },
  ]);
  const readerView = await readMessages(id, "ken");
  expect(readerView.map((message) => ({ body: message.body, read: message.read }))).toEqual([
    { body: "after deletion", read: true },
  ]);
});

it("keeps a later message when the clock retreats", async () => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date("2030-01-01T19:00:00Z"));
    const id = (await memoryMessagesStore.openConversation("ken", "sam"))!;
    const old = await memoryMessagesStore.send(id, "sam", "old");
    vi.setSystemTime(new Date("2030-01-01T22:00:00Z"));
    await memoryMessagesStore.listMessages(id, "ken", { recordRead: true });
    await memoryMessagesStore.deleteConversationForViewer(id, "ken", old!.message.id);
    vi.setSystemTime(new Date("2030-01-01T20:00:00Z"));
    await memoryMessagesStore.deleteConversationForViewer(id, "ken", old!.message.id);
    vi.setSystemTime(new Date("2030-01-01T21:00:00Z"));
    await memoryMessagesStore.send(id, "sam", "still before the original deletion");
    expect((await memoryMessagesStore.listMessages(id, "ken"))?.map(m => m.body)).toEqual(["still before the original deletion"]);
  } finally {
    vi.useRealTimers();
  }
});

it("keeps a message that arrives after the viewer's snapshot", async () => {
  const id = await openDirect();
  await sendAs(id, "sam", { body: "seen" });
  const seen = await readMessages(id, "ken");
  await sendAs(id, "sam", { body: "unseen" });
  asUser("user-ken");
  const deletion = await postThread(id, { action: "delete", handle: "ken", throughMessageId: seen[0]!.id });
  expect(deletion.status).toBe(200);
  expect((await readMessages(id, "ken")).map((message) => message.body)).toEqual(["unseen"]);
});

it("keeps a message sent after deleting an empty snapshot", async () => {
  const id = await openDirect();
  await sendAs(id, "sam", { body: "unseen" });
  asUser("user-ken");
  expect((await postThread(id, { action: "delete", handle: "ken", throughMessageId: null })).status).toBe(200);
  expect((await readMessages(id, "ken")).map(m => m.body)).toEqual(["unseen"]);
});

it("rejects a deletion without a snapshot boundary", async () => {
  const id = await openDirect();
  asUser("user-ken");
  const response = await POST_THREAD(new Request(`${BASE}/${id}`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "delete", handle: "ken" }),
  }), { params: Promise.resolve({ id }) });
  expect(response.status).toBe(400);
});


it.each(["direct", "group"] as const)("refuses deletion through a capped %s snapshot until all older pages load", async kind => {
  const id = kind === "direct" ? await openDirect() : (await (await openGroup(["sam", "jen"])).json()).conversationId;
  for (let index = 1; index <= 401; index += 1) {
    await memoryMessagesStore.send(id, "sam", `Message ${index}`);
  }
  asUser("user-ken");
  const newest = await (await getThread(id, "ken")).json();
  expect(newest.messages).toHaveLength(200);
  expect(newest.messages[0].body).toBe("Message 202");
  expect(newest.hasOlderMessages).toBe(true);
  const boundary = newest.messages.at(-1).id;
  expect((await postThread(id, { action: "delete", handle: "ken", throughMessageId: boundary })).status).toBe(503);
  const middle = await GET_THREAD(new Request(`${BASE}/${id}?handle=ken&beforeSequence=${newest.messages[0].visibilitySequence}`), { params: Promise.resolve({ id }) });
  const middlePage = await middle.json();
  expect(middlePage.messages[0].body).toBe("Message 2");
  expect((await postThread(id, { action: "delete", handle: "ken", throughMessageId: boundary })).status).toBe(503);
  const oldest = await GET_THREAD(new Request(`${BASE}/${id}?handle=ken&beforeSequence=${middlePage.messages[0].visibilitySequence}`), { params: Promise.resolve({ id }) });
  const oldestPage = await oldest.json();
  expect(oldestPage.messages.map((message: { body: string }) => message.body)).toEqual(["Message 1"]);
  expect(oldestPage.hasOlderMessages).toBe(false);
  await memoryMessagesStore.send(id, "sam", "Arrived after the snapshot");
  expect((await postThread(id, { action: "delete", handle: "ken", throughMessageId: boundary })).status).toBe(200);
  expect((await readMessages(id, "ken")).map(message => message.body)).toEqual(["Arrived after the snapshot"]);
});
