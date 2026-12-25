// The durable messages store's READ SHAPE, fenced on a fake PostgREST client.
//
// The inbox used to ask ONE query per conversation (each pulling up to 200
// rows) to find the last message and the unread count, so a 30-conversation
// inbox was 31 serial round trips. The thread read asked for the pair and then
// the rows in sequence, and then WROTE a read_at update on every poll whether
// anything was unread or not. This file counts the queries.

import { createMessageReadAdmin, type Recorded } from "@/__tests__/helpers/messageReadAdmin";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const state = vi.hoisted(() => ({
  queries: [] as Recorded[],
  answer: (() => ({ data: null, error: null })) as (q: Recorded) => { data: unknown; error: { code?: string; message: string } | null },
}));

const fakeAdmin = createMessageReadAdmin(state);

vi.mock("@/lib/supabase", () => ({
  requireSupabaseAdmin: () => fakeAdmin,
  getSupabaseAdmin: () => fakeAdmin,
  isSupabaseConfigured: () => true,
}));

import {
  INBOX_LAST_MESSAGE_WINDOW,
  INBOX_UNREAD_SCAN_CAP,
  supabaseMessagesStore,
} from "@/lib/messagesStore";
import { defined } from "@/__tests__/helpers/defined";
import { messagePhotoServingKey } from "@/lib/messageAttachments";

const C1 = "11111111-1111-4111-8111-111111111111";
const C2 = "22222222-2222-4222-8222-222222222222";

function filterValue(q: { filters: Array<[string, ...unknown[]]> }, name: string): unknown[] | undefined {
  return q.filters.find((f) => f[0] === name)?.slice(1);
}

beforeEach(() => {
  state.queries = [];
});

describe("thread read", () => {
  const pairAnswer = { handle_a: "ken", handle_b: "sam" };

  it("still answers null to a non-participant, whatever the rows read said", async () => {
    state.answer = (q) =>
      q.table === "conversations"
        ? { data: pairAnswer, error: null }
        : { data: [{ id: "m1", conversation_id: C1, sender_handle: "ken", body: "secret", created_at: "x" }], error: null };
    await expect(supabaseMessagesStore.listMessages(C1, "mallory")).resolves.toBeNull();
  });

  it("markRead updates only the viewer's received unread rows, behind the participant check, and counts them", async () => {
    state.answer = (q) => {
      if (q.table === "conversations") return { data: pairAnswer, error: null };
      return { data: [{ id: "m2" }, { id: "m3" }], error: null };
    };
    await expect(supabaseMessagesStore.markRead(C1, "ken")).resolves.toBe(2);
    const update = state.queries.find((q) => q.op === "update");
    expect(update?.table).toBe("messages");
    expect(filterValue(update!, "eq")).toEqual(["conversation_id", C1]);
    expect(filterValue(update!, "neq")).toEqual(["sender_handle", "ken"]);
    expect(filterValue(update!, "is")).toEqual(["read_at", null]);

    state.queries = [];
    await expect(supabaseMessagesStore.markRead(C1, "mallory")).resolves.toBe(0);
    expect(state.queries.some((q) => q.op === "update")).toBe(false);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// F-9 / F-10 / fix task 23 - a failed read may never read as absence, and a
// truncated scan may never read as a confident zero.
// ─────────────────────────────────────────────────────────────────────────────
/** What a per-conversation HEAD re-ask answers, so the assertions can name it. */
const RE_ASKED_COUNT = 1_234;

describe("inbox read is honest about what it could not do", () => {
  const conversationRows = {
    data: [
      { id: C1, handle_a: "ken", handle_b: "sam", last_message_at: "2026-09-05T10:00:00Z" },
      { id: C2, handle_a: "jen", handle_b: "ken", last_message_at: "2026-09-05T09:00:00Z" },
    ],
    error: null,
  };

  it("re-asks per conversation for every count the filled scan could have cut short", async () => {
    // The whole budget spent on C1, so C1's own count may be incomplete and C2
    // was never reached at all. Both are re-asked; neither is reported as 0.
    const truncated = Array.from({ length: INBOX_UNREAD_SCAN_CAP }, () => ({
      conversation_id: C1,
    }));
    state.answer = (q) => {
      if (q.table === "conversations") return conversationRows;
      const isUnreadLane = q.filters.some((f) => f[0] === "is");
      if (!isUnreadLane) {
        return {
          data: [{ conversation_id: C1, sender_handle: "sam", body: "hi", attachment_kind: null }],
          error: null,
        };
      }
      // A HEAD count carries no rows, only a count.
      const asksOneConversation = q.filters.some(
        (f) => f[0] === "eq" && f[1] === "conversation_id",
      );
      if (asksOneConversation) {
        return { data: null, error: null, count: RE_ASKED_COUNT } as never;
      }
      return { data: truncated, error: null };
    };

    const { conversations, status } = await supabaseMessagesStore.listConversations("ken");

    const reAsks = state.queries.filter(
      (q) =>
        q.table === "messages" &&
        q.filters.some((f) => f[0] === "is") &&
        q.filters.some((f) => f[0] === "eq" && f[1] === "conversation_id"),
    );
    expect(reAsks.map((q) => filterValue(q, "eq")?.[1])).toEqual([C1, C2]);
    expect(status).toBe("ready");
    expect(conversations.find((c) => c.id === C1)?.unread).toBe(RE_ASKED_COUNT);
    expect(conversations.find((c) => c.id === C2)?.unread).toBe(RE_ASKED_COUNT);
  });

  it("keeps the conversations when the unread scan fails, and SAYS the read is degraded", async () => {
    state.answer = (q) => {
      if (q.table === "conversations") return conversationRows;
      if (q.filters.some((f) => f[0] === "is")) {
        return { data: null, error: { message: "canceling statement due to statement timeout" } };
      }
      return {
        data: [{ conversation_id: C1, sender_handle: "sam", body: "still here", attachment_kind: null }],
        error: null,
      };
    };

    const { conversations, status } = await supabaseMessagesStore.listConversations("ken");

    expect(status).toBe("degraded");
    expect(conversations.map((c) => c.id)).toEqual([C1, C2]);
    expect(defined(conversations[0]).lastBody).toBe("still here");
    // UNCOUNTED IS NOT ZERO: the field is absent, so no surface can print a
    // confident nothing over a message that is waiting.
    for (const conversation of conversations) {
      expect(conversation.unread).toBeUndefined();
    }
  });
});

describe("taking words back", () => {
  const pairAnswer = { handle_a: "ken", handle_b: "sam" };
  const M = "33333333-3333-4333-8333-333333333333";

  function unsendAnswers(wipeMatches: boolean) {
    state.answer = (q) => {
      if (q.table === "conversations") return { data: pairAnswer, error: null };
      if (q.table === "messages" && q.op === "select") {
        return {
          data: { id: M, sender_handle: "ken", attachment_kind: "photo", unsent_at: null },
          error: null,
        };
      }
      if (q.table === "messages" && q.op === "update") {
        const guarded = q.filters.some((f) => f[0] === "is" && f[1] === "flagged_at");
        return { data: guarded && !wipeMatches ? [] : [{ id: M }], error: null };
      }
      return { data: [], error: null };
    };
  }

  it("wipes an unreported message and names the photo bytes to delete", async () => {
    unsendAnswers(true);
    const outcome = await supabaseMessagesStore.unsendMessage(C1, M, "ken");
    expect(outcome).toMatchObject({
      status: "unsent",
      photoObjectKey: messagePhotoServingKey(C1, M),
    });
    const updates = state.queries.filter((q) => q.op === "update");
    expect(updates).toHaveLength(1);
    expect(filterValue(updates[0]!, "update")?.[0]).toMatchObject({
      body: "",
      attachment_kind: null,
      attachment_object_key: null,
    });
  });

  it("keeps a reported message's content and bytes, marking it alone", async () => {
    // The guarded wipe matched nothing: a report landed first.
    unsendAnswers(false);
    const outcome = await supabaseMessagesStore.unsendMessage(C1, M, "ken");
    expect(outcome).toMatchObject({ status: "unsent", photoObjectKey: null });
    const updates = state.queries.filter((q) => q.op === "update");
    expect(updates).toHaveLength(2);
    expect(Object.keys(filterValue(updates[1]!, "update")?.[0] as object)).toEqual(["unsent_at"]);
  });

  it("refuses somebody else's message without writing anything", async () => {
    unsendAnswers(true);
    await expect(supabaseMessagesStore.unsendMessage(C1, M, "sam")).resolves.toEqual({
      status: "not-found",
    });
    expect(state.queries.some((q) => q.op !== "select")).toBe(false);
  });

  it("keeps legacy deletion marks readable before the sequence migration", async () => {
    state.answer = (q) => {
      if (q.table === "conversations") return { data: pairAnswer, error: null };
      const projection = String(filterValue(q, "select")?.[0]);
      if (projection.includes("sequence")) return { data: null, error: { code: "42703", message: "column visibility_sequence does not exist" } };
      if (q.table === "conversation_deletions") return { data: { deleted_at: "2026-01-02T00:00:00Z" }, error: null };
      return { data: [
        { id: "new", body: "new", created_at: "2026-01-03T00:00:00Z" },
        { id: "old", body: "old", created_at: "2026-01-01T00:00:00Z" },
      ], error: null };
    };
    expect((await supabaseMessagesStore.listMessages(C1, "ken"))?.map(m => m.body)).toEqual(["new"]);
  });

  it("reads only messages after the deletion sequence", async () => {
    state.answer = (q) => {
      if (q.table === "conversations") return { data: pairAnswer, error: null };
      if (q.table === "conversation_deletions") {
        return { data: { deleted_sequence_text: "1" }, error: null };
      }
      return {
        data: [
          { id: "m2", conversation_id: C1, sender_handle: "sam", body: "after", visibility_sequence_text: "2", created_at: "2026-09-05T10:00:00.000401+00:00" },
          { id: "m1", conversation_id: C1, sender_handle: "sam", body: "same instant", visibility_sequence_text: "1", created_at: "2026-09-05T10:00:00.0004+00:00" },
        ],
        error: null,
      };
    };
    const thread = await supabaseMessagesStore.listMessages(C1, "ken");
    expect(thread?.map((m) => m.body)).toEqual(["after"]);
  });
});

describe("removal privacy on durable reads", () => {
  it.each([1, 2])("returns no inbox projection when deletion read %i fails", async (failedRead) => {
    let deletionReads = 0;
    state.answer = (q) => {
      if (q.table === "conversations") return { data: [{ id: C1, handle_a: "ken", handle_b: "sam", last_message_at: "2026-11-10T20:00:00Z" }], error: null };
      if (q.table === "conversation_deletions") {
        deletionReads += 1;
        return deletionReads === failedRead
          ? { data: null, error: { message: "connection reset" } }
          : { data: [], error: null };
      }
      if (q.table === "messages") return { data: [{ conversation_id: C1, body: "deleted secret", sender_handle: "sam" }], error: null };
      return { data: [], error: null };
    };
    await expect(supabaseMessagesStore.listConversations("ken")).resolves.toEqual({ conversations: [], status: "degraded" });
  });

  it.each(
    (["direct", "group"] as const).flatMap((kind) =>
      (["recent-failure", "individual-failure", "success"] as const).map((read) => ({ kind, read })),
    ),
  )("retains a restored $kind chat with $read", async ({ kind, read }) => {
    const restoredMessage = {
      conversation_id: C2, sender_handle: "sam", body: "Hello again",
      created_at: "2028-01-01T00:00:00Z", visibility_sequence_text: "2",
    };
    const rows = [C1, C2].map((id) => ({
      id, kind, handle_a: "ken", handle_b: "sam",
      last_message_at: id === C1 ? "2028-02-01T00:00:00Z" : "2026-01-01T00:00:00Z",
    }));
    state.answer = (q) => {
      if (q.table === "conversation_members") {
        if (filterValue(q, "in")) return {
          data: [C1, C2].flatMap((id) => ["ken", "sam", "jen"].map((handle) => ({ conversation_id: id, handle }))),
          error: null,
        };
        return { data: kind === "group" ? rows.map((row) => ({ conversation_id: row.id })) : [], error: null };
      }
      if (q.table === "conversations") return {
        data: kind === "group" && !filterValue(q, "in") ? [] : rows,
        error: null,
      };
      if (q.table === "conversation_deletions") return {
        data: [{ conversation_id: C2, deleted_sequence_text: "1" }], error: null,
      };
      if (q.table === "messages") {
        if (filterValue(q, "select")?.[0] === "created_at, visibility_sequence_text") return { data: restoredMessage, error: null };
        if (q.filters.some((f) => f[0] === "is")) return { data: [], error: null };
        if (read === "recent-failure" || (read === "individual-failure" && q.single)) {
          return { data: null, error: { message: "connection reset" } };
        }
        if (q.single) return { data: restoredMessage, error: null };
        return {
          data: Array.from({ length: 2 * INBOX_LAST_MESSAGE_WINDOW }, () => ({
            conversation_id: C1, sender_handle: "sam", body: "Busy chat",
            created_at: "2028-02-01T00:00:00Z",
          })),
          error: null,
        };
      }
      return { data: [], error: null };
    };

    const inbox = await supabaseMessagesStore.listConversations("ken");

    expect(inbox.status).toBe(read === "success" ? "ready" : "degraded");
    expect(inbox.conversations.map((row) => row.id)).toEqual([C1, C2]);
    expect(inbox.conversations[1]?.lastBody).toBe(read === "success" ? "Hello again" : undefined);
  });

  it.each(["direct", "group"])("does not restore a deleted %s chat from metadata alone", async (kind) => {
    state.answer = (q) => {
      if (q.table === "conversation_members") return { data: kind === "group" ? [{ conversation_id: C1 }] : [], error: null };
      if (q.table === "conversations") return {
        data: kind === "group" && !filterValue(q, "in") ? [] : [{
          id: C1, handle_a: "ken", handle_b: "sam", kind, last_message_at: "2028-01-01T00:00:00Z",
        }],
        error: null,
      };
      if (q.table === "conversation_deletions") return { data: [{ conversation_id: C1, deleted_sequence_text: "2" }], error: null };
      if (q.table === "messages") {
        const message = { conversation_id: C1, body: "Deleted history", visibility_sequence_text: "1", created_at: "2026-01-01T00:00:00Z" };
        return { data: q.single ? message : [message], error: null };
      }
      return { data: [], error: null };
    };
    await expect(supabaseMessagesStore.listConversations("ken")).resolves.toEqual({ conversations: [], status: "ready" });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// F15 - a group has one read_at per message, so the first reader used to clear
// every member's unread. Each seat now keeps its own mark.
// ─────────────────────────────────────────────────────────────────────────────
describe("a group reads through each member's own seat mark", () => {
  const groupRow = { id: C1, kind: "group", title: null, last_message_at: "2026-11-22T10:02:00Z" };
  const messages = [
    { id: "m1", conversation_id: C1, sender_handle: "ana", body: "one", created_at: "2026-11-22T10:00:00Z", read_at: null },
    { id: "m2", conversation_id: C1, sender_handle: "ana", body: "two", created_at: "2026-11-22T10:02:00Z", read_at: null },
  ];
  const seats = (marks: Record<string, string | null>) =>
    ["ana", "ben", "cal"].map((handle) => ({ conversation_id: C1, handle, last_read_at: marks[handle] ?? null }));

  it.each(["42703", "PGRST204"])("recovers seat reads and writes after 0261 without restarting (%s)", async (code) => {
    let migrated = false;
    const stored = messages.map((message) => ({ ...message, read_at: message.read_at as string | null }));
    const marks: Record<string, string | null> = {};
    const missing = { code, message: 'column conversation_members.last_read_at does not exist' };
    state.answer = (q) => {
      if (q.table === "conversations") {
        return { data: q.single ? groupRow : filterValue(q, "in") ? [groupRow] : [], error: null };
      }
      if (q.table === "conversation_members") {
        const selected = String(filterValue(q, "select")?.[0]);
        if (!migrated && (selected.includes("last_read_at") || q.op === "update")) {
          return { data: null, error: missing };
        }
        if (q.op === "update") {
          const handle = String(q.filters.find((f) => f[0] === "eq" && f[1] === "handle")?.[2]);
          marks[handle] = (filterValue(q, "update")?.[0] as { last_read_at: string }).last_read_at;
          return { data: [{ handle }], error: null };
        }
        const handle = q.filters.find((f) => f[0] === "eq" && f[1] === "handle")?.[2];
        const data = seats(marks).filter((seat) => !handle || seat.handle === handle).map((seat) =>
          Object.fromEntries(selected.split(",").map((column) => {
            const key = column.trim();
            return [key, seat[key as keyof typeof seat]];
          })),
        );
        return { data, error: null };
      }
      if (q.table === "conversation_deletions") return { data: null, error: null };
      if (q.op === "update") {
        const unread = stored.filter((message) => message.read_at === null);
        for (const message of unread) message.read_at = "2026-11-22T10:02:01Z";
        return { data: unread.map(({ id }) => ({ id })), error: null };
      }
      if (q.single) return { data: stored.at(-1), error: null };
      return {
        data: q.filters.some((f) => f[0] === "is" && f[1] === "read_at")
          ? stored.filter((message) => message.read_at === null)
          : [...stored].reverse(),
        error: null,
      };
    };
    await expect(supabaseMessagesStore.listMessages(C1, "cal")).resolves.toMatchObject([
      { id: "m1", read: false }, { id: "m2", read: false },
    ]);
    expect((await supabaseMessagesStore.listConversations("cal")).conversations[0]?.unread).toBe(2);
    await expect(supabaseMessagesStore.markRead(C1, "ben")).resolves.toBe(2);
    expect(state.queries.find((q) => q.op === "update" && q.table === "messages")).toBeDefined();

    migrated = true;
    stored.push({ ...messages[1]!, id: "m3", created_at: "2026-11-22T10:03:00Z", read_at: null });
    state.queries = [];
    await expect(supabaseMessagesStore.markRead(C1, "ben")).resolves.toBe(1);
    expect(marks.ben).toBe("2026-11-22T10:03:00Z");
    expect(state.queries.some((q) => q.table === "messages" && q.op === "update")).toBe(false);
    await expect(supabaseMessagesStore.listMessages(C1, "ben")).resolves.toMatchObject([
      { id: "m1", read: true }, { id: "m2", read: true }, { id: "m3", read: true },
    ]);
    await expect(supabaseMessagesStore.listMessages(C1, "cal")).resolves.toMatchObject([
      { id: "m1", read: true }, { id: "m2", read: true }, { id: "m3", read: false },
    ]);
    expect((await supabaseMessagesStore.listConversations("ben")).conversations[0]?.unread).toBe(0);
    expect((await supabaseMessagesStore.listConversations("cal")).conversations[0]?.unread).toBe(1);
  });
});
