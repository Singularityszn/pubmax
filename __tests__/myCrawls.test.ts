import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/authServer", () => ({
  callerUserId: vi.fn().mockResolvedValue(null),
  verifyCallerAuth: vi.fn(async (request: Request) => {
    const account = request.headers.get("authorization")?.split(" ")[1];
    return account === "my-account" || account === "other-account"
      ? { status: "verified", identity: { id: account } }
      : { status: "absent" };
  }),
}));

import { GET } from "@/app/api/plans/route";
import type { listAccountCrawls } from "@/lib/planAccountCrawls.server";
import { claimPlanMembership } from "@/lib/planCrewIdentity";
import { __resetMemoryPlans, planMemberIdentity, planStore } from "@/lib/planStore";

beforeEach(() => {
  __resetMemoryPlans();
  vi.useFakeTimers({ toFake: ["Date"] });
});
afterEach(() => vi.useRealTimers());

function readCrawls(account: string, before?: string) {
  const url = new URL("http://localhost/api/plans");
  if (before) url.searchParams.set("before", before);
  return GET(new Request(url, { headers: { authorization: `Bearer ${account}` } }));
}

async function createPlan(title: string) {
  const result = await planStore().create({
    title,
    creatorName: "Sam",
    startTime: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    stops: [{ venueId: "venue-a", venueName: "Pub A" }],
  });
  if (!result.ok) throw new Error("Could not seed the Plan");
  return result;
}

it("opens only the account's hosted and joined crawls, newest first", async () => {
  const hosted = await createPlan("Hosted crawl");
  vi.setSystemTime(Date.now() + 1000);
  const joined = await createPlan("Joined crawl");
  await createPlan("Another account's crawl");
  const hostId = hosted.plan.plan.id;
  const joinedId = joined.plan.plan.id;
  const host = await planMemberIdentity(hostId, hosted.memberToken);
  expect(await claimPlanMembership(hostId, host!.memberId, "my-account")).toBe("claimed");
  expect(await planStore().join(joinedId, "Sam", { userId: "my-account" })).toMatchObject({ ok: true });

  const response = await readCrawls("my-account");
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(await response.json()).toEqual({ crawls: [
    { id: joinedId, title: "Joined crawl", startTime: joined.plan.plan.startTime },
    { id: hostId, title: "Hosted crawl", startTime: hosted.plan.plan.startTime },
  ], next: null });
  expect(await (await readCrawls("other-account")).json()).toEqual({ crawls: [], next: null });
  expect((await readCrawls("signed-out")).status).toBe(401);
});

it("reaches each account crawl across page boundaries", async () => {
  type Page = Awaited<ReturnType<typeof listAccountCrawls>>;
  const expected: Array<{ id: string; createdAt: string }> = [];
  for (let index = 0; index < 21; index += 1) {
    vi.setSystemTime(Date.UTC(2026, 11, 2, 18, index));
    const { plan } = await createPlan(`Crawl ${index + 1}`);
    expected.unshift(plan.plan);
    await planStore().join(plan.plan.id, "Sam", { userId: "my-account" });
  }
  const first = await (await readCrawls("my-account")).json() as Page;
  expect(first.crawls).toHaveLength(20);
  expect(first.next).toEqual(expect.any(String));
  const second = await (await readCrawls("my-account", first.next ?? undefined)).json() as Page;
  expect([...first.crawls, ...second.crawls].map(({ id }) => id)).toEqual(expected.map(({ id }) => id));
  expect(second.next).toBeNull();
  expect((await readCrawls("my-account", "invalid-cursor")).status).toBe(400);
});
