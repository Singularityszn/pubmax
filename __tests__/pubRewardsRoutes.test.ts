// Visits a pub confirms: who can make a code, who can use it, and what it says back.

import { beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ caller: null as string | null }));
vi.mock("@/lib/authServer", () => ({
  callerAuthIdentity: async () => (state.caller ? { id: state.caller } : null),
}));
vi.mock("@/lib/venueAliases", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/venueAliases")>(),
  storedVenueIds: async (id: string) => [id],
  resolveCanonicalVenueId: async (id: string) => id,
}));
vi.mock("@/lib/venueWriteTarget.server", () => ({
  resolveWritableVenueId: async (venueId: string) => ({ ok: true, venueId }),
}));

import { POST as useCode } from "@/app/api/business/code/route";
import { DELETE as endReward, POST as addReward } from "@/app/api/business/rewards/route";
import { GET as readRewards, POST as makeCode } from "@/app/api/pub-rewards/route";
import { __resetPintDrops } from "@/lib/pintDrops";
import { readBusinessSummary } from "@/lib/businessSummary.server";
import { __resetPubRewards, pubRewardsStore } from "@/lib/pubRewardsStore";
import { __resetVenueOperators, venueOperatorsStore } from "@/lib/venueOperatorsStore";

const PUB = "venue-crown";
const [FIRST, SECOND] = ["a3270000-0000-4000-8000-00000000000a", "a3270000-0000-4000-8000-00000000000b"];
type Route = (request: Request) => Promise<Response>;
async function send(route: Route, caller: string | null, body: unknown) {
  state.caller = caller;
  const response = await route(new Request("https://pubmaxxing.com/api", { method: "POST", body: JSON.stringify(body) }));
  return { status: response.status, body: await response.json() };
}
async function read(caller: string | null) {
  state.caller = caller;
  return (await readRewards(new Request(`https://pubmaxxing.com/api/pub-rewards?venueId=${PUB}`))).json();
}
async function runs(accountId: string, venueId: string) {
  const store = venueOperatorsStore();
  const claim = await store.claim({ accountId, venueId, evidenceKind: "phone", evidenceNote: "Ring the bar" });
  await store.setState(claim.id, "verified", claim.createdAt);
}

beforeEach(async () => {
  __resetPintDrops();
  __resetPubRewards();
  __resetVenueOperators();
  await runs("landlord", PUB);
  await runs("rival", "venue-lamb");
});

it("lets only the pub's operator set rewards, from the list, up to three", async () => {
  const add = (caller: string | null, kind: string, visits: unknown = 2) => send(addReward, caller, { venueId: PUB, kind, visits });
  expect((await add(null, "snack")).status).toBe(401);
  expect((await add("rival", "snack")).status).toBe(403);
  expect((await add("landlord", "ten free pints")).status).toBe(400);
  expect((await add("landlord", "snack", 1)).status).toBe(400);
  const snack = await add("landlord", "snack");
  expect(snack.status).toBe(201);
  expect((await add("landlord", "snack", 5)).status).toBe(409);
  await add("landlord", "pudding");
  await add("landlord", "hot_drink");
  expect((await add("landlord", "soft_drink")).status).toBe(409);
  expect((await send(endReward, "rival", { venueId: PUB, id: snack.body.reward.id })).status).toBe(403);
  expect((await send(endReward, "landlord", { venueId: PUB, id: snack.body.reward.id })).body).toEqual({ ended: true });
  expect((await read(null)).rewards).toHaveLength(2);
});

it("counts a guest's visit once, for that pub alone, and keeps who they are from the bar", async () => {
  expect((await send(makeCode, "guest", { venueId: PUB })).status).toBe(404);
  const { reward } = (await send(addReward, "landlord", { venueId: PUB, kind: "snack", visits: 2 })).body;
  expect((await send(makeCode, null, { venueId: PUB })).status).toBe(401);
  expect((await send(makeCode, "landlord", { venueId: PUB })).status).toBe(409);
  expect((await send(makeCode, "guest", { venueId: PUB, rewardId: reward.id })).status).toBe(409);
  const { code } = (await send(makeCode, "guest", { venueId: PUB })).body;
  expect(await read("guest")).toMatchObject({ visits: 0, waiting: true });
  const wrong = await send(useCode, "rival", { code, attempt: FIRST });
  const unknown = await send(useCode, "landlord", { code: "ZZZZZZ", attempt: FIRST });
  expect(wrong).toEqual(unknown);
  expect(wrong.status).toBe(404);
  const used = await send(useCode, "landlord", { code: `${code.slice(0, 3)} ${code.slice(3)}`.toLowerCase(), attempt: FIRST });
  expect(used.body).toEqual({ result: { outcome: "visit", visits: 1, kind: null } });
  expect((await send(useCode, "landlord", { code, attempt: SECOND })).status).toBe(404);
  expect((await send(useCode, "landlord", { code, attempt: FIRST })).body).toEqual(used.body);
  expect(await read("guest")).toMatchObject({ visits: 1, waiting: false });
});

it("counts a guest once across both weeks at the same pub and keeps small groups private", async () => {
  const now = Date.parse("2026-12-29T12:00:00Z");
  const store = pubRewardsStore();
  const visit = async (guest: string, daysAgo: number, pub = PUB) => {
    const at = now - daysAgo * 86_400_000;
    const { code } = await store.issueCode(guest, pub, null, at);
    await store.useCode(code, pub, FIRST, at);
  };
  // Tuesday. The two completed weeks run from 14 to 27 December.
  for (const guest of ["one", "two", "three", "four", "five"]) {
    await visit(guest, 15);
    await visit(guest, 2, guest === "five" ? "venue-lamb" : PUB);
  }
  await visit("one", 8);
  await visit("six", 16);
  await visit("six", 3);
  expect((await readBusinessSummary(PUB, now)).returning).toBeNull();
  await visit("five", 2);
  const summary = await readBusinessSummary(PUB, now);
  expect(summary.returning).toBe(5);
  expect(summary.figures.find(({ key }) => key === "visits")).toMatchObject({ total: 6, previous: 1 });
  await visit("one", 1);
  await visit("six", 0);
  const refreshed = await readBusinessSummary(PUB, now);
  expect(refreshed.returning).toBe(5);
  expect(refreshed.figures.find(({ key }) => key === "visits")).toMatchObject({ total: 8, previous: 1 });
  expect((await readBusinessSummary(PUB, Date.parse("2027-01-04T00:00:00Z"))).returning).toBeNull();
  expect(JSON.stringify(summary)).not.toContain("five");
});
