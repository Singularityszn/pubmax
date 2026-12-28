import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// The diary edit door takes the people tagged as well as the day and the words.
// A new @handle and a removed tag go through the With tag store's one consent
// path (`editDiaryTags`), in the name of the session's own Social account.

const state = vi.hoisted(() => ({
  identity: { ok: true as const, accountId: "acct-alice", actor: "profile:social-alice", handle: "alice" },
  social: { ok: true, actor: { accountId: "acct-alice", profileId: "social-alice", handle: "alice" } } as
    | { ok: true; actor: { accountId: string; profileId: string; handle: string } }
    | { ok: false; status: number; code: string; error: string },
  edits: [] as Array<{ actor: unknown; entryId: string; change: { add: string[]; remove: string[] } }>,
  lists: new Map<string, Array<{ id: string; handle: string; state: "proposed" | "approved" }>>(),
}));

vi.mock("@/lib/contributionIdentity.server", () => ({
  resolveContributionIdentity: async () => state.identity,
}));
vi.mock("@/lib/socialAccessServer", () => ({
  requireVerifiedSocialActor: async () => state.social,
}));
vi.mock("@/lib/pintDropWithTagsStore", () => ({
  pintDropWithTagsStore: () => ({
    proposeOnDiary: async () => {},
    editDiaryTags: async (actor: unknown, entryId: string, change: { add: string[]; remove: string[] }) => {
      state.edits.push({ actor, entryId, change: { add: [...change.add], remove: [...change.remove] } });
    },
    diarySummaries: async () => new Map(),
    diaryTagList: async (_owner: string, entries: { id: string }[]) =>
      new Map([...state.lists].filter(([id]) => entries.some((entry) => entry.id === id))),
  }),
}));

import { POST as diaryPost } from "@/app/api/diary/route";
import type { DiaryEntryDTO } from "@/lib/diary";
import { __resetDiary, diaryStore } from "@/lib/diaryStore";
import { __resetPintDrops } from "@/lib/pintDrops";
import { getVenueIndex } from "@/lib/venueIndex";
import { isPubVenueKind } from "@/lib/venueKindFilters";

const TAG = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
let PUB = { id: "", name: "" };
let run = 0;

beforeAll(async () => {
  const index = await getVenueIndex();
  const found = [...index.values()].find((venue) => isPubVenueKind(venue.kind));
  if (!found) throw new Error("venue index is empty");
  PUB = { id: found.id, name: found.name };
});

beforeEach(() => {
  __resetDiary();
  __resetPintDrops();
  run += 1;
  const account = `acct-alice-edit-${run}`;
  // The owner record names the Social profile, and the account ids differ from
  // the profile id as real sign-up gives them (review finding 6, PR 2402).
  state.identity = { ok: true, accountId: account, actor: `profile:social-alice-${run}`, handle: "alice" };
  state.social = { ok: true, actor: { accountId: account, profileId: `social-alice-${run}`, handle: "alice" } };
  state.edits = [];
  state.lists = new Map();
});

function request(body: unknown): Request {
  return new Request("http://localhost/api/diary", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": `203.0.113.${run}` },
    body: JSON.stringify(body),
  });
}

async function created(): Promise<string> {
  const res = await diaryPost(request({ venueId: PUB.id }));
  return ((await res.json()).entry as DiaryEntryDTO).id;
}

describe("With tags on a diary edit", () => {
  it("keeps a restaurant visit private when its owner edits the tags and review together", async () => {
    const venue = [...(await getVenueIndex()).values()].find(row => row.kind === "restaurant")!;
    const opened = await diaryPost(request({ venueId: venue.id, review: "Before" }));
    const { entry } = await opened.json();
    const res = await diaryPost(request({ action: "update", id: entry.id, withAdd: "@priya", review: "After" }));
    expect(res.status).toBe(400);
    expect(state.edits).toEqual([]);
    expect((await diaryStore().get(entry.id))?.review).toBe("Before");
  });

  it("sends added handles and removed tag ids through the store, and nothing else", async () => {
    const id = await created();
    const res = await diaryPost(
      request({ action: "update", id, withAdd: "Jo @Priya", withRemove: [TAG] }),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.tagsSent).toBe(true);
    expect(state.edits).toEqual([
      {
        actor: { profileId: `social-alice-${run}`, handle: "alice", accountId: `acct-alice-edit-${run}` },
        entryId: id,
        change: { add: ["priya"], remove: [TAG] },
      },
    ]);
  });

  it("finds the entry by id AND account, and says so when no Social account can ask", async () => {
    const id = await created();
    state.identity = { ...state.identity, accountId: "acct-somebody-else" };
    const stranger = await diaryPost(request({ action: "update", id, withAdd: "@priya" }));
    expect(stranger.status).toBe(404);
    expect(state.edits).toEqual([]);

    state.identity = { ...state.identity, accountId: `acct-alice-edit-${run}` };
    state.social = { ok: false, status: 401, code: "SOCIAL_SIGN_IN_REQUIRED", error: "Sign in to use Social." };
    const held = await diaryPost(request({ action: "update", id, withAdd: "@priya" }));
    expect(held.status).toBe(200);
    expect((await held.json()).tagsSent).toBe(false);
    expect(state.edits).toEqual([]);
  });
});
