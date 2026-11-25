// The durable messages store's READ SHAPE, fenced on a fake PostgREST client.
//
// The inbox used to ask ONE query per conversation (each pulling up to 200
// rows) to find the last message and the unread count, so a 30-conversation
// inbox was 31 serial round trips. The thread read asked for the pair and then
// the rows in sequence, and then WROTE a read_at update on every poll whether
// anything was unread or not. This file counts the queries.

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));


type Recorded = {
  table: string;
  op: "select" | "update" | "insert" | "upsert" | "delete" | "rpc";
  filters: Array<[string, ...unknown[]]>;
  limit?: number;
  single?: boolean;
};

const state = vi.hoisted(() => ({
  queries: [] as Array<{ table: string; op: string; filters: Array<[string, ...unknown[]]>; limit?: number; single?: boolean }>,
  answer: (() => ({ data: null, error: null })) as (q: {
    table: string;
    op: string;
    filters: Array<[string, ...unknown[]]>;
    limit?: number;
    single?: boolean;
  }) => { data: unknown; error: { code?: string; message: string } | null },
}));

function builder(table: string) {
  const query: Recorded = { table, op: "select", filters: [] };
  const chain: Record<string, unknown> = {};
  const record = (name: string) => (...args: unknown[]) => {
    query.filters.push([name, ...args]);
    return chain;
  };
  chain.select = (...args: unknown[]) => {
    if (query.op === "select") query.filters.push(["select", ...args]);
    else query.filters.push(["returning", ...args]);
    return chain;
  };
  chain.update = (...args: unknown[]) => {
    query.op = "update";
    query.filters.push(["update", ...args]);
    return chain;
  };
  chain.insert = (...args: unknown[]) => {
    query.op = "insert";
    query.filters.push(["insert", ...args]);
    return chain;
  };
  chain.upsert = (...args: unknown[]) => {
    query.op = "upsert";
    query.filters.push(["upsert", ...args]);
    return chain;
  };
  chain.delete = () => {
    query.op = "delete";
    return chain;
  };
  for (const name of ["eq", "neq", "is", "in", "or", "order", "gt", "lt", "not", "range"]) chain[name] = record(name);
  chain.limit = (n: number) => {
    query.limit = n;
    return chain;
  };
  chain.maybeSingle = () => {
    query.single = true;
    return chain;
  };
  chain.single = () => {
    query.single = true;
    return chain;
  };
  chain.then = (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) => {
    state.queries.push(query);
    return Promise.resolve(state.answer(query)).then(resolve, reject);
  };
  return chain;
}

const fakeAdmin = {
  from: (table: string) => builder(table),
  rpc: (name: string, args: Record<string, unknown>) => {
    const query: Recorded = { table: name, op: "rpc", filters: [["rpc", args]] };
    state.queries.push(query);
    return Promise.resolve(state.answer(query));
  },
};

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

describe("inbox read", () => {
  it("answers a whole inbox in one conversations read plus TWO batched message reads, in parallel", async () => {
    state.answer = (q) => {
      // Two DMs and no group, so the group lane finds nothing and costs the
      // inbox one read of the members table and nothing else.
      if (q.table === "conversation_members") return { data: [], error: null };
      if (q.table === "conversations") {
        return {
          data: [
            { id: C1, handle_a: "ken", handle_b: "sam", last_message_at: "2026-09-05T10:00:00Z" },
            { id: C2, handle_a: "jen", handle_b: "ken", last_message_at: "2026-09-05T09:00:00Z" },
          ],
          error: null,
        };
      }
      if (q.table === "messages" && q.filters.some((f) => f[0] === "is")) {
        return { data: [{ conversation_id: C1 }, { conversation_id: C1 }], error: null };
      }
      return {
        data: [
          { id: "m2", conversation_id: C1, sender_handle: "sam", body: "latest in c1", attachment_kind: null },
          { id: "m1", conversation_id: C1, sender_handle: "ken", body: "older in c1", attachment_kind: null },
          { id: "m3", conversation_id: C2, sender_handle: "ken", body: "latest in c2", attachment_kind: "photo" },
        ],
        error: null,
      };
    };

    const { conversations: inbox, status } = await supabaseMessagesStore.listConversations("ken");
    expect(status).toBe("ready");

    const messageReads = state.queries.filter((q) => q.table === "messages");
    expect(state.queries.filter((q) => q.table === "conversations")).toHaveLength(1);
    expect(messageReads).toHaveLength(2);
    for (const read of messageReads) {
      expect(read.op).toBe("select");
      expect(filterValue(read, "in")).toEqual(["conversation_id", [C1, C2]]);
    }
    const recent = messageReads.find((q) => !q.filters.some((f) => f[0] === "is"));
    expect(recent?.limit).toBe(2 * INBOX_LAST_MESSAGE_WINDOW);

    expect(inbox).toEqual([
      { id: C1, otherHandle: "sam", lastMessageId: "m2", lastBody: "latest in c1", lastAt: "2026-09-05T10:00:00Z", lastFromMe: false, unread: 2 },
      { id: C2, otherHandle: "jen", lastMessageId: "m3", lastBody: "latest in c2", lastAt: "2026-09-05T09:00:00Z", lastFromMe: true, unread: 0 },
    ]);
  });

  it("asks for a conversation's last message on its own only when the recent window filled up without it", async () => {
    const busyRows = Array.from({ length: 2 * INBOX_LAST_MESSAGE_WINDOW }, (_, i) => ({
      conversation_id: C1,
      sender_handle: "sam",
      body: `busy ${i}`,
      attachment_kind: null,
    }));
    state.answer = (q) => {
      if (q.table === "conversations") {
        return {
          data: [
            { id: C1, handle_a: "ken", handle_b: "sam", last_message_at: "2026-09-05T10:00:00Z" },
            { id: C2, handle_a: "jen", handle_b: "ken", last_message_at: "2026-09-05T09:00:00Z" },
          ],
          error: null,
        };
      }
      if (q.filters.some((f) => f[0] === "is")) return { data: [], error: null };
      if (q.single) {
        return { data: { id: "quiet-message", conversation_id: C2, sender_handle: "jen", body: "quiet one", attachment_kind: null }, error: null };
      }
      return { data: busyRows, error: null };
    };

    const { conversations: inbox } = await supabaseMessagesStore.listConversations("ken");
    const singles = state.queries.filter((q) => q.single);
    expect(singles).toHaveLength(1);
    expect(filterValue(defined(singles[0]), "eq")).toEqual(["conversation_id", C2]);
    expect(inbox[1]).toMatchObject({ id: C2, lastMessageId: "quiet-message", lastBody: "quiet one", lastFromMe: false });
  });

  it("asks nothing more for an empty inbox", async () => {
    state.answer = () => ({ data: [], error: null });
    await expect(supabaseMessagesStore.listConversations("ken")).resolves.toEqual({
      conversations: [],
      status: "ready",
    });
    // TWO reads, and no more: a conversation's kind names its membership
    // authority, so the pair columns find every DM and the members table finds
    // every group. Neither decorates anything until there is a row to decorate.
    expect(state.queries).toHaveLength(2);
    expect(state.queries.map((q) => q.table).sort()).toEqual([
      "conversation_members",
      "conversations",
    ]);
  });
});

describe("thread read", () => {
  const pairAnswer = { handle_a: "ken", handle_b: "sam" };

  it("asks for the pair and the rows together, and WRITES nothing", async () => {
    state.answer = (q) => {
      if (q.table === "conversations") return { data: pairAnswer, error: null };
      return {
        data: [
          { id: "m2", conversation_id: C1, sender_handle: "sam", body: "two", created_at: "2026-09-05T10:00:01Z", read_at: null, flagged_at: null },
          { id: "m1", conversation_id: C1, sender_handle: "ken", body: "one", created_at: "2026-09-05T10:00:00Z", read_at: "2026-09-05T10:00:02Z", flagged_at: null },
        ],
        error: null,
      };
    };

    const thread = await supabaseMessagesStore.listMessages(C1, "ken");

    // The reader's own delete mark rides in the same parallel round trip.
    expect(state.queries.map((q) => `${q.table}:${q.op}`)).toEqual([
      "conversations:select",
      "messages:select",
      "conversation_deletions:select",
    ]);
    expect(thread?.map((m) => m.body)).toEqual(["one", "two"]);
  });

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

  it("membership answers the pair, and null for an unknown conversation", async () => {
    state.answer = () => ({ data: pairAnswer, error: null });
    await expect(supabaseMessagesStore.membership(C1)).resolves.toEqual({
      kind: "direct",
      handles: ["ken", "sam"],
      title: null,
    });
    state.answer = () => ({ data: null, error: null });
    await expect(supabaseMessagesStore.membership(C1)).resolves.toBeNull();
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

  it("orders the unread scan, so its cap is a WINDOW rather than a silent filter", async () => {
    state.answer = (q) => (q.table === "conversations" ? conversationRows : { data: [], error: null });
    await supabaseMessagesStore.listConversations("ken");

    const unreadScan = state.queries.find(
      (q) => q.table === "messages" && q.filters.some((f) => f[0] === "is"),
    );
    expect(filterValue(unreadScan!, "order")).toEqual(["conversation_id", { ascending: true }]);
    expect(unreadScan?.limit).toBe(INBOX_UNREAD_SCAN_CAP);
  });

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

  it("keeps the conversations when the recent window fails, and says so", async () => {
    state.answer = (q) => {
      if (q.table === "conversations") return conversationRows;
      if (q.table === "conversation_deletions" || q.table === "conversation_members") {
        return { data: [], error: null };
      }
      if (q.filters.some((f) => f[0] === "is")) {
        return { data: [{ conversation_id: C1 }], error: null };
      }
      return { data: null, error: { message: "connection reset" } };
    };

    const { conversations, status } = await supabaseMessagesStore.listConversations("ken");

    expect(status).toBe("degraded");
    expect(conversations.map((c) => c.id)).toEqual([C1, C2]);
    expect(defined(conversations[0]).lastBody).toBeUndefined();
    expect(defined(conversations[0]).unread).toBe(1);
  });

  it("only the CONVERSATIONS read may empty the inbox, and even then it says degraded", async () => {
    state.answer = (q) =>
      q.table === "conversations"
        ? { data: null, error: { message: "statement timeout" } }
        : { data: [], error: null };

    await expect(supabaseMessagesStore.listConversations("ken")).resolves.toEqual({
      conversations: [],
      status: "degraded",
    });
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

  it("passes the displayed message to the deletion RPC", async () => {
    state.answer = (q) => {
      if (q.table === "conversations") return { data: pairAnswer, error: null };
      if (q.op === "rpc") return { data: true, error: null };
      return { data: null, error: null };
    };
    await expect(supabaseMessagesStore.deleteConversationForViewer(C1, "ken", "seen")).resolves.toBe("deleted");
    const write = state.queries.find((q) => q.op === "rpc");
    expect(write?.table).toBe("delete_conversation_through_message");
    expect(filterValue(write!, "rpc")?.[0]).toEqual({ p_conversation_id: C1, p_handle: "ken", p_message_id: "seen" });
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

  type InboxKind = "direct" | "group";
  type InboxRow = { id: string; handle_a: string; handle_b: string; kind: InboxKind; last_message_at: string };

  function inboxRows(count: number, kind: InboxKind): InboxRow[] {
    return Array.from({ length: count }, (_, i) => ({
      id: `chat-${i}`,
      handle_a: "ken",
      handle_b: "sam",
      kind,
      last_message_at: new Date(Date.UTC(2026, 0, 1, 0, 300 - i)).toISOString(),
    }));
  }

  /** A paged inbox: each chat's messages, the viewer's delete marks, and one latest-message read that may fail. */
  function answerInbox(
    rows: InboxRow[],
    kind: InboxKind,
    marks: ReadonlyMap<string, string>,
    newestFor: (row: InboxRow) => string,
    failLatestFor?: string,
  ) {
    state.answer = (q) => {
      if (q.table === "conversation_members") {
        const batch = filterValue(q, "in");
        if (batch) return { data: (batch[1] as string[]).flatMap((id) => ["ken", "sam", "jen"].map((handle) => ({ conversation_id: id, handle }))), error: null };
        if (kind === "direct") return { data: [], error: null };
        const [start, end] = filterValue(q, "range") as number[];
        return { data: rows.slice(start, end! + 1).map((row) => ({ conversation_id: row.id })), error: null };
      }
      if (q.table === "conversations") {
        const ids = filterValue(q, "in")?.[1] as string[] | undefined;
        if (ids) return { data: rows.filter((row) => ids.includes(row.id)), error: null };
        if (kind === "group") return { data: [], error: null };
        const [start, end] = filterValue(q, "range") as number[];
        return { data: rows.slice(start, end! + 1), error: null };
      }
      if (q.table === "conversation_deletions") {
        const ids = filterValue(q, "in")?.[1] as string[];
        return { data: ids.filter((id) => marks.has(id)).map((id) => ({ conversation_id: id, deleted_sequence_text: String(Date.parse(marks.get(id)!)) })), error: null };
      }
      if (q.table === "messages") {
        const id = filterValue(q, "eq")?.[1];
        if (id === failLatestFor && filterValue(q, "select")?.[0] === "created_at, visibility_sequence_text") {
          return { data: null, error: { message: "connection reset" } };
        }
        if (q.filters.some((f) => f[0] === "is")) return { data: [], error: null };
        const ids = filterValue(q, "in")?.[1] as string[] | undefined;
        const messages = rows
          .filter((row) => id ? row.id === id : ids?.includes(row.id))
          .map((row) => ({
            conversation_id: row.id,
            sender_handle: "sam",
            body: `said in ${row.id}`,
            created_at: newestFor(row),
            visibility_sequence_text: String(Date.parse(newestFor(row))),
          }))
          .sort((a, b) => b.created_at.localeCompare(a.created_at));
        return { data: q.single ? messages[0] ?? null : messages, error: null };
      }
      return { data: [], error: null };
    };
  }

  it.each([
    ["direct", false], ["group", false], ["direct", true], ["group", true],
  ] as const)("replenishes the %s inbox after 100 deleted chats (restored: %s)", async (kind, restored) => {
    const rows = inboxRows(201, kind);
    const marks = new Map(rows.slice(0, 100).map((row) => [row.id, "2027-01-01T00:00:00Z"]));
    answerInbox(rows, kind, marks, (row) =>
      restored && row.id === "chat-0" ? "2028-01-01T00:00:00Z" : row.last_message_at,
    );
    const inbox = await supabaseMessagesStore.listConversations("ken");
    expect(inbox.status).toBe("ready");
    expect(inbox.conversations.map((row) => row.id)).toEqual(
      restored
        ? ["chat-0", ...rows.slice(100, 199).map((row) => row.id)]
        : rows.slice(100, 200).map((row) => row.id),
    );
  });

  it.each(["direct", "group"] as const)("uses message time after a delayed metadata update in a %s inbox", async (kind) => {
    const restoredAt = "2028-01-01T12:00:00.000Z";
    const otherAt = "2028-01-01T12:04:00.000Z";
    const rows = inboxRows(2, kind).map((row, index) => ({
      ...row,
      last_message_at: index === 0 ? "2028-01-01T12:05:00.000Z" : otherAt,
    }));
    answerInbox(rows, kind, new Map([["chat-0", "2028-01-01T11:00:00.000Z"]]), (row) =>
      row.id === "chat-0" ? restoredAt : otherAt,
    );

    const inbox = await supabaseMessagesStore.listConversations("ken");

    expect(inbox.status).toBe("ready");
    expect(inbox.conversations.map((row) => ({ id: row.id, lastAt: row.lastAt }))).toEqual([
      { id: "chat-1", lastAt: otherAt },
      { id: "chat-0", lastAt: restoredAt },
    ]);
  });

  it.each(["direct", "group"] as const)(
    "keeps every other %s chat when one deleted chat's latest-message read fails",
    async (kind) => {
      const rows = inboxRows(3, kind);
      // chat-1's only message predates the delete, so it is deleted history.
      answerInbox(rows, kind, new Map([["chat-1", "2027-01-01T00:00:00Z"]]), (row) => row.last_message_at, "chat-1");

      const inbox = await supabaseMessagesStore.listConversations("ken");

      expect(inbox.status).toBe("degraded");
      expect(inbox.conversations.map((row) => row.id)).toEqual(["chat-0", "chat-1", "chat-2"]);
      expect(inbox.conversations.map((row) => row.lastBody)).toEqual([
        "said in chat-0", undefined, "said in chat-2",
      ]);
    },
  );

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

  it("pages older messages by sequence and records only the returned page", async () => {
    const rows = [
      { id: "first", conversation_id: C1, sender_handle: "sam", body: "first", created_at: "2026-11-10T22:00:00Z", visibility_sequence_text: "1" },
      { id: "second", conversation_id: C1, sender_handle: "sam", body: "second", created_at: "2026-11-10T21:00:00Z", visibility_sequence_text: "2" },
      { id: "third", conversation_id: C1, sender_handle: "sam", body: "third", created_at: "2026-11-10T20:00:00Z", visibility_sequence_text: "3" },
    ];
    let recorded: unknown;
    state.answer = (q) => {
      if (q.table === "conversations") return { data: { handle_a: "ken", handle_b: "sam" }, error: null };
      if (q.table === "conversation_deletions") return { data: null, error: null };
      if (q.op === "rpc") {
        recorded = filterValue(q, "rpc")?.[0];
        return { data: null, error: null };
      }
      if (q.table === "messages") {
        const before = filterValue(q, "lt");
        const selected = rows.filter(row => {
          if (!before) return true;
          const [column, value] = before;
          if (column === "visibility_sequence") return BigInt(row.visibility_sequence_text) < BigInt(String(value));
          if (column === "created_at") return row.created_at < String(value);
          throw new Error(`Unsupported comparison column: ${column}`);
        });
        return { data: selected.slice().reverse(), error: null };
      }
      return { data: [], error: null };
    };
    const page = await supabaseMessagesStore.listMessages(C1, "ken", { beforeSequence: "3", recordRead: true });
    expect(page?.map(message => message.body)).toEqual(["first", "second"]);
    expect(recorded).toEqual({ p_conversation_id: C1, p_handle: "ken", p_first_id: "first", p_last_id: "second" });
  });

  it("keeps deleted history unread when a new message restores the thread", async () => {
    const mark = "2";
    const rows = [
      { id: "hidden", created_at: "2026-11-10T19:00:00Z", visibility_sequence: "1", read_at: null },
      { id: "visible", created_at: "2026-11-10T21:00:00Z", visibility_sequence: "3", read_at: null },
    ] as Array<{ id: string; created_at: string; visibility_sequence: string; read_at: string | null }>;
    state.answer = (q) => {
      if (q.table === "conversations") return { data: { handle_a: "ken", handle_b: "sam" }, error: null };
      if (q.table === "conversation_deletions") return { data: { deleted_sequence_text: mark }, error: null };
      if (q.op === "update") {
        const comparison = filterValue(q, "gt");
        const updated = rows.filter((row) => {
          if (!comparison) return true;
          const [column, value] = comparison;
          if (column === "visibility_sequence") return BigInt(row.visibility_sequence) > BigInt(String(value));
          if (column === "created_at") return row.created_at > String(value);
          throw new Error(`Unsupported comparison column: ${column}`);
        });
        for (const row of updated) row.read_at = "2026-11-10T22:00:00Z";
        return { data: updated, error: null };
      }
      return { data: [], error: null };
    };
    await expect(supabaseMessagesStore.markRead(C1, "ken")).resolves.toBe(1);
    expect(rows[0]?.read_at).toBeNull();
    expect(rows[1]?.read_at).not.toBeNull();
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

  it("fails closed before 0230 and reads unsend state after the migration without restarting", async () => {
    let migrated = false;
    state.answer = (q) => {
      if (q.table === "conversations") return { data: { handle_a: "ken", handle_b: "sam" }, error: null };
      if (q.table === "conversation_deletions") return { data: null, error: null };
      const selected = String(filterValue(q, "select")?.[0]);
      if (!migrated && selected.includes("unsent_at")) {
        return { data: null, error: { code: "42703", message: 'column "unsent_at" does not exist' } };
      }
      return { data: [{ id: "retained", conversation_id: C1, sender_handle: "sam", body: "retained evidence", created_at: "2026-11-10T20:00:00Z", ...(selected.includes("unsent_at") ? { unsent_at: "2026-11-10T21:00:00Z" } : {}) }], error: null };
    };
    await expect(supabaseMessagesStore.listMessages(C1, "ken")).rejects.toThrow();
    migrated = true;
    await expect(supabaseMessagesStore.listMessages(C1, "ken")).resolves.toMatchObject([{ body: "", unsent: true }]);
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

  it("moves only the reader's seat, to the newest message, and stamps no message row", async () => {
    state.answer = (q) => {
      if (q.table === "conversations") return { data: groupRow, error: null };
      if (q.table === "conversation_members" && q.op === "update") return { data: [{ handle: "ben" }], error: null };
      if (q.table === "conversation_members") return { data: seats({}), error: null };
      if (q.table === "messages" && q.single) return { data: { created_at: "2026-11-22T10:02:00Z" }, error: null };
      return { data: [], error: null };
    };
    await expect(supabaseMessagesStore.markRead(C1, "ben")).resolves.toBe(1);
    expect(state.queries.some((q) => q.table === "messages" && q.op === "update")).toBe(false);
    const seat = state.queries.find((q) => q.table === "conversation_members" && q.op === "update");
    expect(filterValue(seat!, "update")).toEqual([{ last_read_at: "2026-11-22T10:02:00Z" }]);
    expect(seat!.filters.filter((f) => f[0] === "eq")).toEqual([
      ["eq", "conversation_id", C1],
      ["eq", "handle", "ben"],
    ]);

    state.queries = [];
    state.answer = (q) => {
      if (q.table === "conversations") return { data: groupRow, error: null };
      if (q.table === "conversation_members") return { data: seats({ ben: "2026-11-22T10:02:00Z" }), error: null };
      if (q.table === "messages" && q.single) return { data: { created_at: "2026-11-22T10:02:00Z" }, error: null };
      return { data: [], error: null };
    };
    // Nothing newer than the mark: no write at all.
    await expect(supabaseMessagesStore.markRead(C1, "ben")).resolves.toBe(0);
    expect(state.queries.some((q) => q.op === "update")).toBe(false);
  });

  it("answers read per member in the thread", async () => {
    state.answer = (q) => {
      if (q.table === "conversations") return { data: groupRow, error: null };
      if (q.table === "conversation_members") return { data: seats({ ben: "2026-11-22T10:00:00Z" }), error: null };
      if (q.table === "conversation_deletions") return { data: null, error: null };
      return { data: [...messages].reverse(), error: null };
    };
    await expect(supabaseMessagesStore.listMessages(C1, "ben")).resolves.toMatchObject([
      { id: "m1", read: true },
      { id: "m2", read: false },
    ]);
    await expect(supabaseMessagesStore.listMessages(C1, "cal")).resolves.toMatchObject([
      { id: "m1", read: false },
      { id: "m2", read: false },
    ]);
  });

  it("counts a member's unread from their own mark, and bounds the scan by it", async () => {
    const answerFor = (mark: string | null) => (q: Parameters<typeof state.answer>[0]) => {
      if (q.table === "conversation_members" && filterValue(q, "range")) {
        return { data: [{ conversation_id: C1, last_read_at: mark }], error: null };
      }
      if (q.table === "conversation_members") return { data: seats({}), error: null };
      if (q.table === "conversations") return { data: filterValue(q, "in") ? [groupRow] : [], error: null };
      if (q.table === "messages" && q.filters.some((f) => f[0] === "is")) {
        return { data: messages.map(({ conversation_id, created_at }) => ({ conversation_id, created_at })), error: null };
      }
      return { data: q.single ? messages[1] : [...messages].reverse(), error: null };
    };
    state.answer = answerFor("2026-11-22T10:00:00Z");
    const ben = await supabaseMessagesStore.listConversations("ben");
    expect(ben.conversations[0]?.unread).toBe(1);
    const scan = state.queries.find((q) => q.table === "messages" && q.filters.some((f) => f[0] === "is"));
    expect(filterValue(scan!, "or")).toEqual([
      `conversation_id.not.in.(${C1}),and(conversation_id.eq.${C1},created_at.gt."2026-11-22T10:00:00Z")`,
    ]);

    state.queries = [];
    state.answer = answerFor(null);
    const cal = await supabaseMessagesStore.listConversations("cal");
    expect(cal.conversations[0]?.unread).toBe(2);
  });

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
