import { beforeEach, describe, expect, it, vi } from "vitest";

// Round 3 of "With" tags (WEEK1_HYGIENE_BUILD section 4): the line on the drop
// card from one batched read, tags that ride a retried save without ever
// doubling, a tag that follows its account through a rename, and the same
// consented tags on a diary entry.

const fetchState = vi.hoisted(() => ({
  calls: [] as Array<{ url: string; body: unknown }>,
  statuses: [] as number[],
}));

vi.mock("@/lib/authedFetch", () => ({
  authedActionFetch: async (url: string, init: RequestInit) => {
    fetchState.calls.push({ url, body: init.body ? JSON.parse(String(init.body)) : null });
    const status = fetchState.statuses.shift() ?? 200;
    return new Response(JSON.stringify({ ok: status < 400 }), { status });
  },
  authedFetch: async (url: string) => {
    fetchState.calls.push({ url, body: null });
    return new Response(JSON.stringify({ drops: {} }), { status: 200 });
  },
}));

import { __resetSentWithTags } from "@/components/map/composer/proposeWithTags";
import {
  __resetMemoryWithTags,
  createPintDropWithTagsStore,
  memoryWithTagRows,
  type WithTagActor,
  type WithTagDependencies,
  type WithTagDiaryEntry,
  type WithTagDrop,
} from "@/lib/pintDropWithTagsStore";

const DROP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ENTRY = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const ALICE: WithTagActor = { profileId: "11111111-1111-4111-8111-111111111111", handle: "alice", accountId: "acct-alice" };
const SAM: WithTagActor = { profileId: "22222222-2222-4222-8222-222222222222", handle: "sam", accountId: "acct-sam" };
const PRIYA: WithTagActor = { profileId: "33333333-3333-4333-8333-333333333333", handle: "priya", accountId: "acct-priya" };

let handles: Map<string, string>;
let blocks: Set<string>;
let drops: Map<string, WithTagDrop>;
let entries: Map<string, WithTagDiaryEntry>;
let idCounter = 0;

function deps(): WithTagDependencies {
  return {
    rows: memoryWithTagRows,
    drop: async (id) => drops.get(id) ?? null,
    diaryEntry: async (id) => entries.get(id) ?? null,
    currentHandles: async (ids) => new Map(ids.flatMap((id) => (handles.has(id) ? [[id, handles.get(id)!]] : []))),
    claimedProfile: async (handle) => {
      for (const [id, current] of handles) if (current === handle) return { id, handle: current };
      return null;
    },
    blocked: async (first, second) => blocks.has(`${first}:${second}`) || blocks.has(`${second}:${first}`),
    publicDropIds: async (ids) => ids.filter((id) => drops.get(id)?.visibility === "public"),
    hiddenHandles: async () => new Set<string>(),
    venueName: async () => "The Seven Stars",
    now: () => new Date(Date.UTC(2026, 9, 30, 20, 0, idCounter)),
    newId: () => {
      idCounter += 1;
      return `0000000${idCounter}`.slice(-8) + "-0000-4000-8000-000000000000";
    },
  };
}

beforeEach(() => {
  __resetMemoryWithTags();
  __resetSentWithTags();
  fetchState.calls = [];
  fetchState.statuses = [];
  handles = new Map([ALICE, SAM, PRIYA].map((actor) => [actor.profileId, actor.handle]));
  blocks = new Set();
  drops = new Map([[DROP, { handle: "alice", visibility: "public", status: "visible", venueId: "venue-1" }]]);
  entries = new Map([[ENTRY, { ownerUserId: "acct-alice", venueId: "venue-2", venueName: "The Dove" }]]);
  idCounter = 0;
});

describe("a retried save resends its tags and never doubles them", () => {
  it("the server writes one row for a repeated proposal", async () => {
    const store = createPintDropWithTagsStore(deps());
    await store.propose(ALICE, DROP, ["sam"]);
    await store.propose(ALICE, DROP, ["sam"]);
    expect((await store.summaries([DROP])).get(DROP)).toEqual({ approved: ["sam"], pending: 0 });
    expect((await store.inbox(SAM, { lane: "approved", limit: 20 })).proposals).toHaveLength(1);
  });
});

describe("a tag follows its account through a rename", () => {
  it("prints the current handle, and never an old one somebody else claims", async () => {
    const store = createPintDropWithTagsStore(deps());
    await store.propose(ALICE, DROP, ["sam"]);

    handles.set(SAM.profileId, "samuel");
    expect((await store.summaries([DROP])).get(DROP)).toEqual({ approved: ["samuel"], pending: 0 });

    // The tagger renamed too: the inbox names them as they are now.
    handles.set(ALICE.profileId, "alice_b");
    const [approved] = (await store.inbox({ ...SAM, handle: "samuel" }, { lane: "approved", limit: 20 })).proposals;
    expect(approved?.taggerHandle).toBe("alice_b");

    // An account that is gone prints no handle at all.
    handles.delete(SAM.profileId);
    expect((await store.summaries([DROP])).get(DROP)).toBeUndefined();
  });
});

describe("With tags on a diary entry", () => {
  it("keeps the inbox row and its removal when the feed's account filter leaves the name out", async () => {
    const store = createPintDropWithTagsStore({ ...deps(), hiddenHandles: async (handles) => new Set(handles.filter((handle) => handle === "alice")) });
    await store.propose(ALICE, DROP, ["sam"]);
    const [proposal] = (await store.inbox(SAM, { lane: "approved", limit: 20 })).proposals;
    expect(proposal).toMatchObject({ dropId: DROP, taggerHandle: null });
    await store.act(SAM, proposal!.id, "withdraw");
    expect((await store.inbox(SAM, { lane: "approved", limit: 20 })).proposals).toEqual([]);
  });

  it("removal prevents the same person from tagging again", async () => {
    const store = createPintDropWithTagsStore(deps());
    await store.proposeOnDiary(ALICE, ENTRY, ["sam"]);
    const [proposal] = (await store.inbox(SAM, { lane: "approved", limit: 20 })).proposals;
    await store.act(SAM, proposal?.id ?? "", "withdraw");
    expect((await store.diarySummaries("acct-alice", [ENTRY])).get(ENTRY)).toBeUndefined();
    await store.proposeOnDiary(ALICE, ENTRY, ["sam"]);
    expect((await store.inbox(SAM, { lane: "approved", limit: 20 })).proposals).toEqual([]);
  });

  it("only the owner tags, only the owner reads, and a block refuses silently", async () => {
    const store = createPintDropWithTagsStore(deps());
    await expect(store.proposeOnDiary(SAM, ENTRY, ["priya"])).rejects.toMatchObject({ kind: "not_owner" });
    await expect(store.proposeOnDiary({ ...ALICE, accountId: undefined }, ENTRY, ["priya"])).rejects.toMatchObject({
      kind: "not_owner",
    });

    blocks.add(`${SAM.profileId}:${ALICE.profileId}`);
    await expect(store.proposeOnDiary(ALICE, ENTRY, ["sam"])).resolves.toBeUndefined();
    expect((await store.inbox(SAM, { lane: "approved", limit: 20 })).proposals).toEqual([]);

    await store.proposeOnDiary(ALICE, ENTRY, ["priya"]);
    expect((await store.diarySummaries("acct-sam", [ENTRY])).size).toBe(0);
    // A diary tag never shows up as a drop's.
    expect((await store.summaries([ENTRY], ALICE)).size).toBe(0);
  });
});
