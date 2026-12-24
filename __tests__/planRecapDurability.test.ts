import { randomUUID } from "node:crypto";

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/supabase")>();
  return {
    ...actual,
    isSupabaseConfigured: () => false,
    requiresSupabaseStore: () => false,
  };
});
vi.mock("@/lib/serverEnv", () => ({ assertServerEnv: () => {} }));
vi.mock("@/lib/authServer", () => ({
  callerUserId: async (request: Request) => request.headers.get("x-test-user"),
}));

import {
  GET as LIST_PENDING,
  PUT as UPSERT_PENDING,
  POST as CLAIM_PENDING,
} from "@/app/api/me/pending-plan-recaps/route";
import { POST as SAVE_RECAP } from "@/app/api/plans/[id]/recap/route";
import { __resetNightMemoryStore, listNightMemories, listNightMoments } from "@/lib/nightMemoryStore";
import { pendingPlanRecapFromCompletion } from "@/lib/planRecap";
import {
  __resetPendingPlanRecapStore,
  pendingPlanRecapStore,
} from "@/lib/pendingPlanRecapStore";
import { __resetMemoryPlans, planStore } from "@/lib/planStore";
import { PLAN_HTTP_ONLY_SESSION } from "@/lib/planSessionCapability";

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

describe("Plan recap durability: complete → refresh → claim → Memory", () => {
  beforeEach(() => {
    __resetMemoryPlans();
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
      idempotencyKey: "recap-durability-arrival",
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

  it.each(["body", "cookie"])("claims one private Memory with account auth and a %s Plan capability across refresh and retry", async (source) => {
    const fixture = await completedPlan();
    const recap = {
      ...pendingPlanRecapFromCompletion(fixture.completion, "Thursday orbit"),
      stops: pendingPlanRecapFromCompletion(fixture.completion, "Thursday orbit").stops.map((stop) => ({
        ...stop,
        caption: stop.position === 0 ? "First pint of the night" : "",
      })),
    };

    // Complete path: signed-in writer parks the device draft on the account.
    const upserted = await UPSERT_PENDING(new Request("http://localhost/api/me/pending-plan-recaps", {
      method: "PUT",
      headers: { "content-type": "application/json", "x-test-user": "user-1" },
      body: JSON.stringify({ recap }),
    }));
    expect(upserted.status).toBe(200);
    expect(await upserted.json()).toMatchObject({
      private: true,
      draft: { completionId: fixture.completion.id, title: "Thursday orbit" },
    });

    // Refresh: owner-scoped draft is still there; no Memory yet.
    const refreshed = await LIST_PENDING(new Request("http://localhost/api/me/pending-plan-recaps", {
      headers: { "x-test-user": "user-1" },
    }));
    expect(refreshed.status).toBe(200);
    const listed = await refreshed.json() as {
      drafts: Array<{ completionId: string }>;
      memoryCompletionIds: string[];
    };
    expect(listed.drafts).toHaveLength(1);
    expect(listed.memoryCompletionIds).toEqual([]);
    expect(JSON.stringify(listed)).not.toContain("memberToken");
    expect(JSON.stringify(listed)).not.toContain("latitude");
    expect(JSON.stringify(listed)).not.toContain("visibility\":\"public");

    // Explicit keep-device leaves Memories empty.
    const kept = await CLAIM_PENDING(new Request("http://localhost/api/me/pending-plan-recaps", {
      method: "POST",
      headers: { "content-type": "application/json", "x-test-user": "user-1" },
      body: JSON.stringify({ action: "claim", choice: "keep-device" }),
    }));
    expect(kept.status).toBe(200);
    expect(await listNightMemories("user-1")).toHaveLength(0);

    // Claim bring-device promotes to one private Memory (idempotent on repeat).
    const claimBody = {
      action: "claim",
      choice: "bring-device",
      ownerId: "user-2",
      items: [{ recap, memberToken: source === "cookie" ? PLAN_HTTP_ONLY_SESSION : fixture.memberToken }],
    };
    const claimHeaders = {
      "content-type": "application/json",
      "x-test-user": "user-1",
      authorization: "Bearer account-access-token",
      ...(source === "cookie" ? {
        cookie: `pubmax_plan_member_${fixture.plan.plan.id}=${encodeURIComponent(fixture.memberToken)}`,
      } : {}),
    };
    const claimed = await CLAIM_PENDING(new Request("http://localhost/api/me/pending-plan-recaps", {
      method: "POST",
      headers: claimHeaders,
      body: JSON.stringify(claimBody),
    }));
    expect(claimed.status).toBe(201);
    const claimPayload = await claimed.json() as {
      claimed: boolean;
      private: boolean;
      memories: Array<{ memory: { ownerId: string; planCompletionId: string; visibility: string }; moments: unknown[] }>;
    };
    expect(claimPayload).toMatchObject({ claimed: true, private: true });
    expect(claimPayload.memories).toHaveLength(1);
    expect(claimPayload.memories[0]?.memory).toMatchObject({
      ownerId: "user-1",
      planCompletionId: fixture.completion.id,
      visibility: "private",
    });
    expect(JSON.stringify(claimPayload)).not.toContain("\"public\"");
    expect(JSON.stringify(claimPayload)).not.toContain(fixture.memberToken);
    expect(await listNightMemories("user-2")).toHaveLength(0);

    const again = await CLAIM_PENDING(new Request("http://localhost/api/me/pending-plan-recaps", {
      method: "POST",
      headers: claimHeaders,
      body: JSON.stringify(claimBody),
    }));
    expect(again.status).toBe(201);

    const memories = await listNightMemories("user-1");
    expect(memories).toHaveLength(1);
    expect(memories[0]).toMatchObject({
      planCompletionId: fixture.completion.id,
      visibility: "private",
      title: "Thursday orbit",
    });
    const moments = await listNightMoments("user-1", memories[0]!.id);
    expect(moments).toHaveLength(3);
    expect(moments.some((moment) => moment.caption === "First pint of the night")).toBe(true);
    expect(moments.every((moment) => moment.visibility === "private")).toBe(true);

    // Draft is spent after successful claim.
    expect(await pendingPlanRecapStore().list("user-1")).toHaveLength(0);
  });

  it("save route still creates one Memory per completionId and clears the owner draft", async () => {
    const fixture = await completedPlan();
    const recap = pendingPlanRecapFromCompletion(fixture.completion, "Thursday orbit");
    await pendingPlanRecapStore().upsert("user-1", recap);

    const request = () => new Request(`http://localhost/api/plans/${fixture.plan.plan.id}/recap`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-test-user": "user-1" },
      body: JSON.stringify({ memberToken: fixture.memberToken, recap }),
    });
    expect((await SAVE_RECAP(request(), ctx(fixture.plan.plan.id))).status).toBe(201);
    expect((await SAVE_RECAP(request(), ctx(fixture.plan.plan.id))).status).toBe(201);
    expect(await listNightMemories("user-1")).toHaveLength(1);
    expect(await pendingPlanRecapStore().list("user-1")).toHaveLength(0);
  });

  it.each([
    { label: "forged", memberToken: "forged-token", status: 403, code: "MEMBER_FORBIDDEN" },
    { label: "missing", memberToken: undefined, status: 400, code: "INVALID_RECAP_CLAIM" },
    { label: "unrestored", memberToken: PLAN_HTTP_ONLY_SESSION, status: 403, code: "MEMBER_FORBIDDEN" },
  ])("rejects claim without auth and an account bearer with a $label Plan capability", async ({ memberToken, status, code }) => {
    const fixture = await completedPlan();
    const recap = pendingPlanRecapFromCompletion(fixture.completion, "Thursday orbit");
    const signedOut = await CLAIM_PENDING(new Request("http://localhost/api/me/pending-plan-recaps", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        action: "claim",
        choice: "bring-device",
        items: [{ recap, memberToken: fixture.memberToken }],
      }),
    }));
    expect(signedOut.status).toBe(401);

    const refused = await CLAIM_PENDING(new Request("http://localhost/api/me/pending-plan-recaps", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-test-user": "user-1",
        authorization: "Bearer account-access-token",
      },
      body: JSON.stringify({
        action: "claim",
        choice: "bring-device",
        items: [{ recap, memberToken }],
      }),
    }));
    expect(refused.status).toBe(status);
    expect(await refused.json()).toMatchObject({ code });
    expect(await listNightMemories("user-1")).toHaveLength(0);
  });

  it("does not park a conflicted save under owner scope", async () => {
    const fixture = await completedPlan();
    const recap = {
      ...pendingPlanRecapFromCompletion(fixture.completion, "Thursday orbit"),
      stops: pendingPlanRecapFromCompletion(fixture.completion, "Thursday orbit").stops.map((stop, index) => ({
        ...stop,
        venueId: `tampered-${index}`,
      })),
    };
    const response = await SAVE_RECAP(
      new Request(`http://localhost/api/plans/${fixture.plan.plan.id}/recap`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-test-user": "user-1" },
        body: JSON.stringify({ memberToken: fixture.memberToken, recap }),
      }),
      ctx(fixture.plan.plan.id),
    );
    expect(response.status).toBe(409);
    expect(await pendingPlanRecapStore().list("user-1")).toHaveLength(0);
  });

  it("never deletes or replaces words another device wrote after this one last looked", async () => {
    const fixture = await completedPlan();
    const phoneA = pendingPlanRecapFromCompletion(fixture.completion, "Words on phone A");
    const phoneB = { ...phoneA, title: "Newer words on phone B" };
    const send = (method: "PUT" | "POST", body: unknown) => (method === "PUT" ? UPSERT_PENDING : CLAIM_PENDING)(
      new Request("http://localhost/api/me/pending-plan-recaps", {
        method,
        headers: { "content-type": "application/json", "x-test-user": "user-1" },
        body: JSON.stringify(body),
      }),
    );
    const titles = async () => (await pendingPlanRecapStore().list("user-1")).map((draft) => draft.title);
    const [writeA, writeB, sameWords] = [randomUUID(), randomUUID(), randomUUID()];
    expect((await send("PUT", { recap: phoneA, writeId: writeA, known: [writeA] })).status).toBe(200);
    expect((await send("PUT", { recap: phoneB, writeId: writeB, known: [writeA, writeB] })).status).toBe(200);

    // A late write, a tab from before revisions, a discard and a save all leave phone B's words.
    expect((await send("PUT", { recap: phoneA, writeId: writeA, known: [writeA] })).status).toBe(409);
    expect((await send("PUT", { recap: phoneA })).status).toBe(409);
    await send("POST", { action: "discard", completionId: phoneA.completionId, known: [writeA] });
    const save = (body: object) => SAVE_RECAP(new Request(`http://localhost/api/plans/${fixture.plan.plan.id}/recap`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-test-user": "user-1" },
      body: JSON.stringify({ memberToken: fixture.memberToken, recap: phoneA, ...body }),
    }), ctx(fixture.plan.plan.id));
    expect((await save({ known: [writeA] })).status).toBe(201);
    expect((await save({})).status).toBe(201);
    expect(await titles()).toEqual(["Newer words on phone B"]);

    // Phone B goes back to the first words. They are the same words in a newer revision.
    expect((await send("PUT", { recap: phoneA, writeId: sameWords, known: [writeB, sameWords] })).status).toBe(200);
    await send("POST", { action: "discard", completionId: phoneA.completionId, known: [writeA] });
    expect((await save({ known: [writeA] })).status).toBe(201);
    expect(await titles()).toEqual(["Words on phone A"]);

    await send("POST", { action: "discard", completionId: phoneA.completionId, known: [sameWords] });
    expect(await titles()).toEqual([]);
  });
});
