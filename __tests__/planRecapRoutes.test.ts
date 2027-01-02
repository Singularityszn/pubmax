import { beforeEach, describe, expect, it, vi } from "vitest";

const completionRead = vi.hoisted(() => ({ fails: false, finalPintDropId: null as string | null }));
vi.mock("@/lib/planSeatAccount.server", async (original) => (await import("./helpers/planSeatAccount")).seatsDoEverything(await original<typeof import("@/lib/planSeatAccount.server")>()));
vi.mock("@/lib/planStore", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/planStore")>();
  return {
    ...actual,
    planCompletionResult: async (id: string) => {
      if (completionRead.fails) return { ok: false, error: "error" };
      const result = await actual.planCompletionResult(id);
      if (!result.ok || !result.completion || !completionRead.finalPintDropId) return result;
      return { ok: true, completion: { ...result.completion, finalPintDropId: completionRead.finalPintDropId } };
    },
  };
});
vi.mock("@/lib/authServer", () => ({
  callerUserId: async (request: Request) => request.headers.get("x-test-user"),
}));

import { GET as READ_RECAP, POST as SAVE_RECAP } from "@/app/api/plans/[id]/recap/route";
import { POST as CONFIRM_STORY } from "@/app/api/night-stories/[id]/publish-confirmations/route";
import { POST as PROPOSE_STORY } from "@/app/api/night-stories/[id]/publish-proposals/route";
import { __resetNightMemoryStore, acceptStoryContribution, addStoryMoment, createNightStory, declineStoryContributionResult, getNightStoryWorkspace, listNightMemories, listNightMoments, readPublishedRecapSource, removeNightMoment, upsertStoryContributor } from "@/lib/nightMemoryStore";
import { __resetMemoryProfiles, profileStore } from "@/lib/profileStore";
import { memoryPlans } from "@/lib/planMemory.server";
import { pintDropsStore } from "@/lib/pintDropsStore";
import { pendingPlanRecapFromCompletion } from "@/lib/planRecap";
import { promotePendingPlanRecapToMemory } from "@/lib/planRecapPromote.server";
import { __resetPendingPlanRecapStore, pendingPlanRecapStore } from "@/lib/pendingPlanRecapStore";
import { wordsKey, wordsOf } from "@/lib/recapNightWords";
import { __resetMemoryPlans, planStore } from "@/lib/planStore";

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

describe("completed Plan recap promotion", () => {
  beforeEach(() => {
    __resetMemoryPlans();
    __resetMemoryProfiles();
    __resetNightMemoryStore();
    __resetPendingPlanRecapStore();
  });

  async function completedPlan() {
    const created = await planStore().create({
      title: "Thursday orbit",
      creatorName: "Host",
      startTime: "2026-07-16T19:00:00.000Z",
      stops: [
        { venueId: "venue-a", venueName: "First Pub" },
        { venueId: "venue-b", venueName: "Second Pub" },
        { venueId: "venue-c", venueName: "Third Pub" },
      ],
    });
    if (!created.ok) throw new Error("fixture failed");
    const arrival = await planStore().addAction(created.plan.plan.id, created.memberToken, {
      type: "arrived",
      stopPosition: 0,
      idempotencyKey: "recap-fixture-arrival",
    });
    if (!arrival.ok) throw new Error("arrival fixture failed");
    const completed = await planStore().complete(created.plan.plan.id, created.memberToken, {
      expectedRouteRevision: 1,
      ending: "get_home",
      endingSelection: {
        kind: "get_home",
        optionId: "transport:nearest-station",
        evidenceSnapshot: { label: "Nearest station", confidence: "unknown" },
      },
    });
    if (!completed.ok) throw new Error("completion fixture failed");
    return { ...created, completion: completed.completion };
  }

  it("never calls a finished night unfinished when the completion read fails", async () => {
    const { plan: { plan: { id } }, memberToken } = await completedPlan();
    const readAsMember = () => READ_RECAP(new Request(`http://localhost/api/plans/${id}/recap`, {
      headers: { cookie: `pubmax_plan_member_${id}=${encodeURIComponent(memberToken)}` },
    }), ctx(id));

    completionRead.fails = true;
    const failed = await readAsMember();
    completionRead.fails = false;
    expect(failed.status).toBe(503);
    expect(await failed.json()).toMatchObject({ code: "PLAN_STORE_UNAVAILABLE", retryable: true });

    // The last pint of the night: a failed read says so, and the rest of the recap still opens.
    completionRead.finalPintDropId = "drop-last";
    const listVisible = vi.spyOn(pintDropsStore(), "listVisible").mockRejectedValueOnce(new Error("store down"));
    expect(await (await readAsMember()).json()).toMatchObject({ completed: true, pintUnread: true, view: { pints: [] } });
    listVisible.mockRestore();
    completionRead.finalPintDropId = null;

    const retried = await (await readAsMember()).json();
    expect(retried).toMatchObject({ visibility: "member", completed: true, stopCount: 3 });
    expect(retried).not.toHaveProperty("pintUnread");
  });

  it("names everyone who tapped I'm here as checked in, and nobody else", async () => {
    const created = await planStore().create({
      title: "Night out", creatorName: "Host", startTime: "2026-07-16T19:00:00.000Z",
      stops: [{ venueId: "venue-a", venueName: "First Pub" }, { venueId: "venue-b", venueName: "Second Pub" }],
    });
    if (!created.ok) throw new Error("fixture failed");
    const id = created.plan.plan.id;
    const ana = await planStore().join(id, "Ana", { collaborationAuthorized: true });
    const ben = await planStore().join(id, "Ben", { collaborationAuthorized: true });
    if (!ana.ok || !ben.ok) throw new Error("join fixture failed");
    for (const [token, key] of [[created.memberToken, "host-arrival-key"], [ana.memberToken, "ana-arrival-key-1"]] as const) {
      expect(await planStore().addAction(id, token, { type: "arrived", stopPosition: 0, idempotencyKey: key })).toMatchObject({ ok: true });
    }
    expect(await planStore().addAction(id, ben.memberToken, { type: "skipped", stopPosition: 1, idempotencyKey: "ben-skipped-key-1" })).toMatchObject({ ok: true });
    expect(await planStore().complete(id, created.memberToken, {
      expectedRouteRevision: 1, ending: "get_home",
      endingSelection: { kind: "get_home", optionId: "transport:nearest-station", evidenceSnapshot: { label: "Nearest station", confidence: "unknown" } },
    })).toMatchObject({ ok: true });

    const read = await READ_RECAP(new Request(`http://localhost/api/plans/${id}/recap`, {
      headers: { cookie: `pubmax_plan_member_${id}=${encodeURIComponent(ben.memberToken)}` },
    }), ctx(id));
    expect((await read.json()).night.mates).toEqual([
      { name: "Host", here: true }, { name: "Ana", here: true }, { name: "Ben", here: false },
    ]);
  });

  it("keeps signed-out recaps local and rejects invalid member capabilities", async () => {
    const fixture = await completedPlan();
    const recap = pendingPlanRecapFromCompletion(fixture.completion, "Thursday orbit");
    const signedOut = await SAVE_RECAP(new Request(`http://localhost/api/plans/${fixture.plan.plan.id}/recap`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: `pubmax_plan_member_${fixture.plan.plan.id}=${encodeURIComponent(fixture.memberToken)}`,
      },
      body: JSON.stringify({ memberToken: fixture.memberToken, recap }),
    }), ctx(fixture.plan.plan.id));
    expect(signedOut.status).toBe(401);

    const forbidden = await SAVE_RECAP(new Request(`http://localhost/api/plans/${fixture.plan.plan.id}/recap`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-test-user": "user-1",
        authorization: "Bearer account-access-token",
      },
      body: JSON.stringify({ memberToken: "forged", recap }),
    }), ctx(fixture.plan.plan.id));
    expect(forbidden.status).toBe(403);
  });

  it("requires a separate Plan capability after account authentication", async () => {
    const fixture = await completedPlan();
    const recap = pendingPlanRecapFromCompletion(fixture.completion, "Thursday orbit");
    const response = await SAVE_RECAP(new Request(`http://localhost/api/plans/${fixture.plan.plan.id}/recap`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-test-user": "user-1",
        authorization: `Bearer ${fixture.memberToken}`,
      },
      body: JSON.stringify({ recap }),
    }), ctx(fixture.plan.plan.id));
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: "INVALID_RECAP" });
    expect(await listNightMemories("user-1")).toHaveLength(0);
  });

  it.each(["body", "cookie"])("creates one idempotent private Memory with account auth and a %s Plan capability", async (source) => {
    const fixture = await completedPlan();
    const original = pendingPlanRecapFromCompletion(fixture.completion, "Thursday orbit");
    const recap = { ...original, stops: original.stops.map((stop) => ({ ...stop, caption: `Caption ${stop.position + 1}` })) };
    const request = () => new Request(`http://localhost/api/plans/${fixture.plan.plan.id}/recap`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-test-user": "user-1",
        authorization: "Bearer account-access-token",
        ...(source === "cookie" ? {
          cookie: `pubmax_plan_member_${fixture.plan.plan.id}=${encodeURIComponent(fixture.memberToken)}`,
        } : {}),
      },
      body: JSON.stringify({ ...(source === "body" ? { memberToken: fixture.memberToken } : {}), recap }),
    });
    expect((await SAVE_RECAP(request(), ctx(fixture.plan.plan.id))).status).toBe(201);
    expect((await SAVE_RECAP(request(), ctx(fixture.plan.plan.id))).status).toBe(201);
    const memories = await listNightMemories("user-1");
    expect(memories).toHaveLength(1);
    expect(memories[0]).toMatchObject({ planCompletionId: fixture.completion.id, visibility: "private" });
    expect(await listNightMoments("user-1", memories[0]!.id)).toHaveLength(3);
  });

  it("answers each finished night with its own Memory and album, to its own account only", async () => {
    const nights = [await completedPlan(), await completedPlan()];
    const call = (night: typeof nights[number], user: string, recap?: object) => {
      const id = night.plan.plan.id;
      const request = new Request(`http://localhost/api/plans/${id}/recap`, {
        method: recap ? "POST" : "GET",
        headers: { "content-type": "application/json", "x-test-user": user, cookie: `pubmax_plan_member_${id}=${encodeURIComponent(night.memberToken)}` },
        body: recap && JSON.stringify({ recap, onlyIfAbsent: true }),
      });
      return (recap ? SAVE_RECAP : READ_RECAP)(request, ctx(id));
    };
    const [older, newer] = nights.map((night, index) => ({
      night, recap: pendingPlanRecapFromCompletion(night.completion, `Night ${index + 1}`),
    }));
    const { memory } = await (await call(older!.night, "user-1", older!.recap)).json();
    const album = await createNightStory("user-1", { memoryId: memory.id, title: "Night 1" });
    const latest = await (await call(newer!.night, "user-1", newer!.recap)).json();

    expect((await (await call(older!.night, "user-1")).json()).kept).toEqual({ memoryId: memory.id, storyId: album!.id, words: { title: "Night 1", captions: ["", "", ""] }, draft: null });
    expect((await (await call(newer!.night, "user-1")).json()).kept).toMatchObject({ memoryId: latest.memory.id, storyId: null });
    expect((await (await call(older!.night, "user-2")).json()).kept).toEqual({ memoryId: null, storyId: null, words: null, draft: null });

    // Both hosts used the Plan's title. Only an accepted invite adds the other album to the choice.
    await profileStore().createOwned("alex", "user-2");
    const friend = await (await call(older!.night, "user-2", older!.recap)).json();
    const own = await createNightStory("user-2", { memoryId: friend.memory.id, title: "Night 1" });
    const invite = () => upsertStoryContributor("user-1", album!.id, { handle: "alex" });
    const forAlex = async () => (await (await call(older!.night, "user-2")).json()).kept;
    expect((await invite())?.status).toBe("invited");
    expect(JSON.stringify(await forAlex())).not.toContain(album!.id);
    expect(await getNightStoryWorkspace("user-2", album!.id)).toBeNull();
    await acceptStoryContribution("user-2", album!.id);
    const joined = await forAlex();
    expect(joined.storyId).toBe(own!.id);
    expect(joined.albums).toHaveLength(2);
    expect(joined.albums).toEqual(expect.arrayContaining([
      { id: own!.id, title: "Night 1", host: true },
      { id: album!.id, title: "Night 1", host: false },
    ]));
    expect(JSON.stringify((await (await call(newer!.night, "user-2")).json()).kept)).not.toContain(album!.id);
    await invite();
    expect((await declineStoryContributionResult("user-2", album!.id)).ok).toBe(true);
    expect(JSON.stringify(await forAlex())).not.toContain(album!.id);
    expect(await getNightStoryWorkspace("user-2", album!.id)).toBeNull();

    const again = await call(older!.night, "user-1", { ...older!.recap, title: "Blank from another phone" });
    expect(await again.json()).toMatchObject({ existing: true, memory: { id: memory.id } });
    expect((await listNightMemories("user-1")).map((item) => item.title).sort()).toEqual(["Night 1", "Night 2"]);
  });

  it("shows and offers no visit to a pub that replaced the one the crew was in", async () => {
    const created = await planStore().create({
      title: "Swapped", creatorName: "Host", startTime: "2026-07-16T19:00:00.000Z",
      stops: ["original", "moved", "other"].map((venueId) => ({ venueId, venueName: venueId })),
    });
    if (!created.ok) throw new Error("fixture failed");
    const { plan, memberToken } = created;
    const id = plan.plan.id;
    for (const [stopPosition, venueId] of [[0, "original"], [1, "moved"]] as const) {
      const arrival = await planStore().addAction(id, memberToken, {
        type: "arrived", stopPosition, venueId, expectedRouteRevision: 1, idempotencyKey: `swapped-arrival-${venueId}`,
      });
      expect(arrival.ok).toBe(true);
    }
    // The store now refuses to replace a pub with a check-in. Older plans can hold this.
    const stored = memoryPlans.get(id)!;
    stored.stops = ["replacement", "other", "moved"].map((venueId, position) => ({ venueId, venueName: venueId, position }));
    stored.plan.routeRevision = 2;
    const done = await planStore().complete(id, memberToken, {
      expectedRouteRevision: 2, ending: "get_home",
      endingSelection: { kind: "get_home", optionId: "transport:nearest-station", evidenceSnapshot: { label: "Nearest station", confidence: "unknown" } },
    });
    if (!done.ok) throw new Error("completion fixture failed");
    expect(done.completion.qualifyingArrival?.stopPosition).toBe(0);

    const read = await READ_RECAP(new Request(`http://localhost/api/plans/${id}/recap`, { headers: { authorization: `Bearer ${memberToken}` } }), ctx(id));
    const { night } = await read.json();
    expect(night.stops.filter((stop: { visited: boolean }) => stop.visited).map((stop: { venueId: string }) => stop.venueId)).toEqual(["moved"]);

    const saved = await promotePendingPlanRecapToMemory("user-1", pendingPlanRecapFromCompletion(done.completion, "Swapped"), memberToken);
    if (!saved.ok) throw new Error("save fixture failed");
    const album = await createNightStory("user-1", { memoryId: saved.memory.id, title: "Swapped" });
    const workspace = await getNightStoryWorkspace("user-1", album!.id);
    expect(workspace!.moments.filter((moment) => !moment.unvisited).map((moment) => moment.venueId)).toEqual(["moved"]);
  });

  it("publishes a planned pub only with a proven check-in, at propose and again at confirm", async () => {
    const { completion, memberToken } = await completedPlan();
    const saved = await promotePendingPlanRecapToMemory("user-1", pendingPlanRecapFromCompletion(completion, "Thursday"), memberToken);
    if (!saved.ok) throw new Error("save fixture failed");
    const story = await createNightStory("user-1", { memoryId: saved.memory.id, title: "Thursday" });
    const id = story!.id;
    const photo = await addStoryMoment("user-1", id, { kind: "photo", caption: "At the bar", venueId: "venue-b", altText: "Two pints" }, { mediaObjectKey: "user-1/bar.jpg" });
    const quote = await addStoryMoment("user-1", id, { kind: "quote", caption: "One more" });
    const send = async (route: typeof PROPOSE_STORY, body: object) => {
      const response = await route(new Request("http://localhost/api/night-stories", {
        method: "POST", headers: { "content-type": "application/json", "x-test-user": "user-1" }, body: JSON.stringify(body),
      }), ctx(id));
      return { status: response.status, body: await response.json() };
    };
    const propose = (momentIds: string[]) => send(PROPOSE_STORY, { momentIds, visibility: "public" });
    const planned = saved.moments.map((moment) => moment.id);
    const [visited, unvisited] = planned;

    expect((await propose([...planned, photo!.id, quote!.id])).status).toBe(409);
    expect((await propose([unvisited!])).status).toBe(409);
    const allowed = [visited!, photo!.id, quote!.id];
    const offer = await propose(allowed);
    expect(offer.status).toBe(201);
    const token = { proposalId: offer.body.proposal.id, confirmationToken: offer.body.confirmationToken };

    completionRead.fails = true;
    const [stale, unproven, notes] = [await send(CONFIRM_STORY, token), await propose([visited!]), await propose([photo!.id, quote!.id])];
    completionRead.fails = false;
    expect([stale.status, unproven.status, notes.status]).toEqual([409, 409, 201]);
    expect(await readPublishedRecapSource(id)).toEqual({ status: "absent" });

    expect((await send(CONFIRM_STORY, token)).status).toBe(200);
    const read = await readPublishedRecapSource(id);
    expect(read.status === "found" && read.source.moments.map((moment) => moment.id).sort()).toEqual([...allowed].sort());
  });

  it("keeps the first save and the other draft when two tabs try to replace the same notes", async () => {
    const { plan, memberToken, completion } = await completedPlan();
    const id = plan.plan.id;
    const typed = pendingPlanRecapFromCompletion(completion, "Saturday");
    typed.stops[0]!.caption = "table at the back";
    const other = pendingPlanRecapFromCompletion(completion, "Saturday");
    other.stops[1]!.caption = "lost the scarf here";
    const post = async (recap: object, how: object) => {
      const response = await SAVE_RECAP(new Request(`http://localhost/api/plans/${id}/recap`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-test-user": "user-1" },
        body: JSON.stringify({ memberToken, recap, ...how }),
      }), ctx(id));
      return { status: response.status, body: await response.json() };
    };
    await pendingPlanRecapStore().upsert("user-1", other);

    const [first, second] = await Promise.all([post(typed, { onlyIfAbsent: true }), post(other, { onlyIfAbsent: true })]);
    expect([first.status, second.status]).toEqual([201, 200]);
    expect(second.body.kept).toMatchObject({
      memoryId: first.body.memory.id,
      words: wordsOf(typed),
      draft: wordsOf(other),
    });

    const account = await pendingPlanRecapStore().getByCompletion("user-1", completion.id);
    expect((await post(typed, { known: [account!.revision] })).status).toBe(201);
    const replaces = wordsKey(wordsOf(typed));
    const phone = { ...other, title: "Different title" };
    const attempts = await Promise.all([post(other, { replaces }), post(phone, { replaces }), post(other, {})]);
    expect(attempts.map((reply) => reply.status)).toEqual([409, 409, 409]);
    const held = { memoryId: first.body.memory.id, words: wordsOf(typed), draft: wordsOf(other) };
    const retry = await post(phone, { onlyIfAbsent: true, repairMemoryId: first.body.memory.id });
    expect(retry.body.kept).toEqual(expect.objectContaining(held));

    // A failed second write leaves just the title. Two repairs can only add a single set of pubs.
    for (const moment of first.body.moments) await removeNightMoment("user-1", moment.id);
    const repair = { onlyIfAbsent: true, repairMemoryId: first.body.memory.id };
    const stale = await post(other, { ...repair, repairMemoryId: "wrong" });
    expect(stale.status).toBe(409);
    const repairs = await Promise.all([post(typed, repair), post(phone, repair)]);
    for (const reply of repairs) expect(reply.body.kept).toMatchObject(held);
    expect(await listNightMemories("user-1")).toHaveLength(1);
  });

  it.each(["route snapshot", "completion time"])("rejects a client-tampered %s", async (field) => {
    const fixture = await completedPlan();
    const recap = pendingPlanRecapFromCompletion(fixture.completion, "Thursday orbit");
    if (field === "route snapshot") {
      recap.stops[0] = { ...recap.stops[0]!, venueId: "different-venue" };
    } else {
      recap.completedAt = new Date(Date.parse(recap.completedAt) + 1000).toISOString();
    }
    const response = await SAVE_RECAP(new Request(`http://localhost/api/plans/${fixture.plan.plan.id}/recap`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-test-user": "user-1" },
      body: JSON.stringify({ memberToken: fixture.memberToken, recap }),
    }), ctx(fixture.plan.plan.id));
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "RECAP_CONFLICT", retryable: false });
    expect(await listNightMemories("user-1")).toHaveLength(0);
  });
});
