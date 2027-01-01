import { readdirSync } from "node:fs";
import path from "node:path";
import { beforeEach, expect, it, vi } from "vitest";

vi.mock("next/server", async (original) => ({ ...await original<typeof import("next/server")>(), after: () => undefined }));
vi.mock("@/lib/authServer", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/authServer")>(),
  verifyCallerAuth: async (request: Request) => (await import("./helpers/inviteRsvpAccount")).testAccountVerification(request),
}));
const claim = vi.hoisted(() => ({ fails: false }));
vi.mock("@/lib/planCrewIdentity", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/planCrewIdentity")>();
  return {
    ...actual,
    claimPlanMembership: async (...args: Parameters<typeof actual.claimPlanMembership>) =>
      claim.fails ? "error" as const : actual.claimPlanMembership(...args),
  };
});

import { POST as CREATE } from "@/app/api/plans/route";
import { GET as READ, PATCH } from "@/app/api/plans/[id]/route";
import { PUT as CLAIM } from "@/app/api/plans/[id]/session/route";
import { GET as PRESENTATION, PUT as CHANGE_PRESENTATION } from "@/app/api/plans/[id]/presentation/route";
import { GUEST_PLAN_ADDRESS_DAY_LIMIT, GUEST_PLAN_ADDRESS_LIMIT, GUEST_PLAN_ADDRESS_WINDOW_MS, GUEST_PLAN_DEVICE_LIMIT, GUEST_PLAN_SITE_LIMIT, GUEST_PLAN_SITE_WINDOW_MS } from "@/lib/guestPlan";
import { GUEST_PLAN_LIFE_DAYS } from "@/lib/guestPlanNight";
import { PLAN_COVER_FIELD } from "@/lib/planCover";
import { planMemberCookieName } from "@/lib/planMemberCapability";
import { ACCOUNTLESS_SEAT_ROUTES } from "@/lib/planSeatAccount.server";
import { PLAN_HTTP_ONLY_SESSION, PLAN_SEAT_HEADER } from "@/lib/planSessionCapability";
import { __resetMemoryPlans, memoryPlanHostUserId, planInviteToken, planStore, resolvePlanIdByInviteToken } from "@/lib/planStore";
import { __resetPintDrops, reserveRateLimit } from "@/lib/pintDrops";
import { __resetMemoryProfiles, memoryProfileStore } from "@/lib/profileStore";
import { accountWithHandle, AUTH_UNAVAILABLE_HEADERS, signedInAs } from "./helpers/inviteRsvpAccount";

function save(headers: Record<string, string>, creatorName = "@bank_host", key = `plan-save-${crypto.randomUUID()}`, startTime = "2026-07-11T17:30:00.000Z", mysteryEnabled?: boolean) {
  return CREATE(new Request("http://localhost/api/plans", {
    method: "POST",
    headers: { "idempotency-key": key, ...headers },
    body: JSON.stringify({
      title: "Friday near Bank",
      mysteryEnabled,
      startTime,
      creatorName,
      stops: [{ venueId: "venue-xjf3n0" }, { venueId: "venue-16pnwmm" }],
    }),
  }));
}

const DAY_MS = 24 * 60 * 60_000;
const at = (id: string) => ({ params: Promise.resolve({ id }) });
/** The cookies a browser keeps from an answer, as the header it sends back. */
const kept = (response: Response) => response.headers.getSetCookie().map((cookie) => cookie.split(";")[0]).join("; ");

/** A Plan saved with no account, and the cookies of the browser that saved it. */
async function guestSave(cookie = "", key?: string, startTime?: string) {
  const response = await save(cookie ? { cookie } : {}, "", key, startTime);
  const body = await response.clone().json() as { plan?: { plan: { id: string }; crew: Array<{ name: string }> }; memberToken?: string; created?: boolean; code?: string };
  return { response, body, id: body.plan?.plan.id ?? "", cookie: kept(response) };
}

function cancel(id: string, headers: Record<string, string>) {
  return PATCH(new Request(`http://localhost/api/plans/${id}`, {
    method: "PATCH", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ status: "abandoned" }),
  }), at(id));
}

/** The claim the app sends at its person's ask. It names the Plan to keep. `keep: null` is a claim nobody asked for. */
function claimFor(id: string, headers: Record<string, string>, keep: string | null = id) {
  return CLAIM(new Request(`http://localhost/api/plans/${id}/session`, { method: "PUT", headers, ...(keep ? { body: JSON.stringify({ keep }) } : {}) }), at(id));
}

beforeEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  claim.fails = false;
  __resetPintDrops();
  __resetMemoryPlans();
  __resetMemoryProfiles();
});

it("starts hidden on explicit guest save, binds retries and leaves later changes account-only", async () => {
  const key = `mystery-${crypto.randomUUID()}`;
  const start = new Date(Date.now() + 3_600_000).toISOString();
  const created = await save({}, "", key, start, true);
  expect(created.status).toBe(201);
  const body = await created.json();
  expect(body.mysteryEnabled).toBe(true);
  const headers = { cookie: kept(created), "content-type": "application/json" };
  const id = body.plan.plan.id;
  const url = `http://localhost/api/plans/${id}/presentation`;
  expect(await (await PRESENTATION(new Request(url, { headers }), at(id))).json()).toMatchObject({ mysteryEnabled: true });
  expect((await CHANGE_PRESENTATION(new Request(url, { headers, method: "PUT",
    body: JSON.stringify({ expectedRouteRevision: 1, mysteryEnabled: false }) }), at(id))).ok).toBe(false);
  expect(await (await save(headers, "", key, start, true)).json()).toMatchObject({ created: false, mysteryEnabled: true });
  expect((await save(headers, "", key, start)).status).toBe(409);
});

it.each([
  ["signed in without a handle", signedInAs("user-no-handle"), 403, "HANDLE_REQUIRED"],
  ["unable to check the sign-in", AUTH_UNAVAILABLE_HEADERS, 503, undefined],
])("refuses to save a Plan %s", async (_name, headers, status, code) => {
  const response = await save(headers);
  expect(response.status).toBe(status);
  if (code) expect((await response.json()).code).toBe(code);
});

it.each([
  ["signed out", {}, 401],
  ["without a handle", signedInAs("user-no-handle"), 403],
])("refuses to publish a comparison vote %s", async (_name, headers, status) => {
  const response = await CREATE(new Request("http://localhost/api/plans", {
    method: "POST", headers: { "idempotency-key": `comparison-${crypto.randomUUID()}`, ...headers },
    body: JSON.stringify({ startTime: "2026-07-11T17:30:00.000Z", shortlist: { comparisonVenueIds: ["venue-a", "venue-b"] } }),
  }));
  expect(response.status).toBe(status);
  expect(response.headers.get("set-cookie")).toBeNull();
});

it("names the host from the verified account and gives that account the host seat", async () => {
  await accountWithHandle("someone_else");
  const response = await save(await accountWithHandle("bank_host"), "@someone_else");
  expect(response.status).toBe(201);
  const { plan } = await response.json() as { plan: { plan: { id: string }; crew: Array<{ name: string }> } };
  expect(plan.crew[0]?.name).toBe("@bank_host");
  expect(memoryPlanHostUserId(plan.plan.id)).toBe("user-bank_host");
});

it("refuses a retryable answer without a capability when the host seat cannot be claimed, and a retry claims it", async () => {
  const headers = await accountWithHandle("bank_host");
  const key = `plan-save-${crypto.randomUUID()}`;
  claim.fails = true;
  const refused = await save(headers, "@bank_host", key);
  expect(refused.status).toBe(503);
  expect(await refused.json()).toMatchObject({ code: "PLAN_CREATE_UNAVAILABLE", retryable: true });
  expect(refused.headers.get("set-cookie")).toBeNull();

  claim.fails = false;
  const retried = await save(headers, "@bank_host", key);
  expect(retried.status).toBe(201);
  const { plan } = await retried.json() as { plan: { plan: { id: string } } };
  expect(memoryPlanHostUserId(plan.plan.id)).toBe("user-bank_host");
});

it("replays the same Plan when the host renamed their handle between a refused save and its retry", async () => {
  const headers = await accountWithHandle("bank_host");
  const key = `plan-save-${crypto.randomUUID()}`;
  claim.fails = true;
  expect((await save(headers, "@bank_host", key)).status).toBe(503);

  claim.fails = false;
  vi.spyOn(memoryProfileStore, "getHandleByUserId").mockResolvedValue("bank_renamed");
  const retried = await save(headers, "@bank_host", key);
  expect(retried.status).toBe(201);
  const { plan } = await retried.json() as { plan: { plan: { id: string } } };
  expect(memoryPlanHostUserId(plan.plan.id)).toBe("user-bank_host");
});

it("saves a Plan with no account, stores no name, and keeps the seat's secret in cookies that scripts cannot read", async () => {
  const saved = await guestSave();
  expect(saved.response.status).toBe(201);
  expect(saved.body.plan?.crew[0]?.name).toBe("Your host");
  expect(memoryPlanHostUserId(saved.id)).toBeNull();
  expect(saved.body.memberToken).toBe(PLAN_HTTP_ONLY_SESSION);
  const cookies = saved.response.headers.getSetCookie();
  expect(cookies.map((cookie) => cookie.split("=")[0]).sort()).toEqual(["pubmax_guest", `pubmax_plan_member_${saved.id}`]);
  for (const cookie of cookies) {
    expect(cookie).toContain("HttpOnly");
    expect(JSON.stringify(saved.body)).not.toContain(decodeURIComponent(cookie.split(";")[0]!.split("=")[1]!));
  }
});

it("checks a lost save only for the same browser and request, without creating another Plan", async () => {
  const key = `plan-save-${crypto.randomUUID()}`;
  const saved = await guestSave("", key);
  const check = (cookie: string, title = "Friday near Bank", account = {}) => CREATE(new Request("http://localhost/api/plans", {
    method: "POST", headers: { cookie, "idempotency-key": key, ...account },
    body: JSON.stringify({ checkSave: {
      title, startTime: "2026-07-11T17:30:00.000Z",
      stops: [{ venueId: "venue-xjf3n0" }, { venueId: "venue-16pnwmm" }],
    } }),
  }));
  const stranger = await guestSave();
  const missing = await check(stranger.cookie);
  expect(missing.status).toBe(404);
  expect(missing.headers.getSetCookie()).toHaveLength(0);
  expect((await guestSave(stranger.cookie, key)).body.created).toBe(true);
  expect((await check(saved.cookie, "A different plan")).status).toBe(409);
  const recovered = await check(saved.cookie);
  expect(recovered.status).toBe(201);
  const original = { created: false, plan: { plan: { id: saved.id } }, memberToken: PLAN_HTTP_ONLY_SESSION };
  expect(await recovered.json()).toMatchObject(original);
  const owner = await accountWithHandle("owner");
  expect((await claimFor(saved.id, { ...owner, cookie: saved.cookie })).status).toBe(200);
  expect(await (await check(saved.cookie, undefined, owner)).json()).toMatchObject(original);
  expect((await check(saved.cookie, undefined, await accountWithHandle("other"))).status).toBe(404);
});

it("lets only the browser that saved a Plan with no account change it", async () => {
  const key = `plan-save-${crypto.randomUUID()}`;
  const saved = await guestSave("", key);

  // Another browser knows the Plan, and even the request key, and still holds no seat.
  const other = await guestSave("", key);
  expect(other.id).not.toBe(saved.id);
  const strangers: Array<Record<string, string>> = [
    {},
    { cookie: other.cookie },
    { authorization: `Bearer ${key}` },
    { [PLAN_SEAT_HEADER]: key },
    { [PLAN_SEAT_HEADER]: PLAN_HTTP_ONLY_SESSION, cookie: other.cookie },
  ];
  for (const headers of strangers) {
    expect((await cancel(saved.id, headers)).ok).toBe(false);
  }
  expect((await planStore().get(saved.id))?.plan.status).toBe("draft");

  // The same browser sending the same request again gets its own Plan back, and uses no new place.
  expect((await guestSave(saved.cookie, key)).id).toBe(saved.id);
  expect((await cancel(saved.id, { cookie: saved.cookie })).status).toBe(200);
  expect((await planStore().get(saved.id))?.plan.status).toBe("abandoned");
});

/** A body that passes each route's own checks, so every route reaches its seat check. */
const WALK_BODY = {
  status: "abandoned", type: "arrived", stopPosition: 0, expectedRouteRevision: 1, venueId: "venue-xjf3n0",
  expectedArrivalId: crypto.randomUUID(), ending: "get_home", mysteryEnabled: false, decision: "rejected", vibe: "quiet",
  endingSelection: { kind: "get_home", optionId: "walk", evidenceSnapshot: { label: "Walk home", confidence: "high" } },
  budgetBand: "standard", atmosphereChip: "cosy", inviteToken: "walk", rsvpId: "walk",
};

/** Each read a Plan route answers by its query, so the walk reaches every seat check behind a GET. */
const WALK_READS = ["", "?meta=1", "?times=1", "?view=receipt"];

it("opens only the named reads and writes to a seat with no account, on every Plan route", async () => {
  const saved = await guestSave();
  const root = path.join(process.cwd(), "app/api/plans/[id]");
  const params = { params: Promise.resolve({ id: saved.id, constraintId: saved.id, inviteId: saved.id, proposalId: saved.id }) };
  // A cookie that names no seat: what a stranger who knows the Plan could send.
  const stranger = `${planMemberCookieName(saved.id)}=${crypto.randomUUID()}`;
  const open: string[] = [];
  const unclear: string[] = [];
  for (const file of readdirSync(root, { recursive: true, encoding: "utf8" }).filter((name) => name.endsWith("route.ts"))) {
    const route = await import(/* @vite-ignore */ path.join(root, file)) as Record<string, ((request: Request, context: unknown) => Promise<Response>) | undefined>;
    const dir = path.dirname(file) === "." ? "" : `/${path.dirname(file)}`;
    // A read is open when the seat's cookie gets an answer that a stranger's cookie does not.
    for (const query of route.GET ? WALK_READS : []) {
      const [seat, wrongSeat] = await Promise.all([saved.cookie, stranger].map(async (cookie) => {
        const response = await route.GET!(new Request(`http://localhost/api/plans/${saved.id}${dir}${query}`, { headers: { cookie } }), params);
        return `${response.status} ${await response.text()}`;
      }));
      if (seat !== wrongSeat && !open.includes(`GET /api/plans/[id]${dir}`)) open.push(`GET /api/plans/[id]${dir}`);
    }
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
      const name = `${method} /api/plans/[id]${dir}`;
      const photo = name === "POST /api/plans/[id]/cover" ? new FormData() : null;
      photo?.set(PLAN_COVER_FIELD, new File(["a photo"], "cover.jpg", { type: "image/jpeg" }));
      const response = await route[method]?.(new Request(`http://localhost/api/plans/${saved.id}${dir}`, {
        method,
        headers: { cookie: saved.cookie, "idempotency-key": `walk-${crypto.randomUUID()}` },
        body: photo ?? JSON.stringify({ ...WALK_BODY, ...(dir === "/invite-rsvp" ? { status: "going" } : {}) }),
      }), params);
      if (response?.ok) open.push(name);
      else if (response && response.status !== 401 && response.status !== 403) unclear.push(`${name} ${response.status}`);
    }
  }
  // A route that is not in the list gives that seat nothing, and so does a route added later.
  expect(open.sort()).toEqual(Object.values(ACCOUNTLESS_SEAT_ROUTES).sort());
  // Any other answer means the route stopped before its seat check: give WALK_BODY what that route asks for.
  expect(unclear).toEqual([]);
  expect((await planStore().get(saved.id))?.plan.status).toBe("abandoned");
});

it("refuses a save and a change that another site sends from this browser", async () => {
  const crossSite = { "sec-fetch-site": "cross-site", origin: "https://evil.example", "content-type": "text/plain" };
  const refused = await save(crossSite, "");
  expect([refused.status, refused.headers.get("set-cookie")]).toEqual([403, null]);
  expect((await save({ ...crossSite, ...await accountWithHandle("bank_host") })).status).toBe(201);

  const saved = await guestSave();
  expect((await cancel(saved.id, { ...crossSite, cookie: saved.cookie })).status).toBe(401);
  expect((await planStore().get(saved.id))?.plan.status).toBe("draft");
});

it("gives the Plan to the account that asks from that browser, once, and then the cookie alone changes nothing", async () => {
  const key = `plan-save-${crypto.randomUUID()}`;
  const saved = await guestSave("", key);
  const first = await accountWithHandle("first");
  expect((await claimFor(saved.id, signedInAs("user-elsewhere"))).status).toBe(403);
  expect(memoryPlanHostUserId(saved.id)).toBeNull();

  // Two accounts ask at the same moment. One takes the Plan and the other is told so.
  const answers = await Promise.all([first, signedInAs("user-second")].map((account) => claimFor(saved.id, { ...account, cookie: saved.cookie })));
  expect(answers.map((answer) => answer.status).sort()).toEqual([200, 409]);
  expect(await answers[0]!.json()).toEqual({ claimed: true, role: "host" });
  expect(memoryPlanHostUserId(saved.id)).toBe("user-first");

  expect(await (await claimFor(saved.id, { ...first, cookie: saved.cookie })).json()).toEqual({ claimed: false, role: "host" });
  expect((await claimFor(saved.id, { ...signedInAs("user-second"), cookie: saved.cookie })).status).toBe(409);
  expect(memoryPlanHostUserId(saved.id)).toBe("user-first");
  const signedOut = await cancel(saved.id, { cookie: saved.cookie });
  expect(signedOut.status).toBe(401);
  expect((await signedOut.json()).code).toBe("PLAN_SIGN_IN_REQUIRED");

  // That browser sends its save again with no sign-in. The Plan is the account's now, so the answer carries no Plan and no seat.
  const replay = await guestSave(saved.cookie, key);
  expect([replay.response.status, replay.body.code, replay.body.plan]).toEqual([401, "PLAN_SIGN_IN_REQUIRED", undefined]);
  expect(replay.response.headers.get("set-cookie")).toBeNull();
  // Only the browser id cookie reaches the create route. The seat cookie is scoped to the Plan.
  const cookie = saved.cookie.split("; ").find((part) => part.startsWith("pubmax_guest="))!;
  const own = await save({ ...first, cookie }, "", key);
  expect(own.status).toBe(201);
  expect(await own.json()).toMatchObject({ created: false, plan: { plan: { id: saved.id } }, memberToken: PLAN_HTTP_ONLY_SESSION });
  expect(kept(own)).toContain(`${planMemberCookieName(saved.id)}=`);
  expect(memoryPlanHostUserId(saved.id)).toBe("user-first");
  const changed = await save({ ...first, cookie }, "", key, "2026-07-11T19:30:00.000Z");
  expect(changed.status).toBe(409);
});

it("does not take an unclaimed Plan or another account's Plan on a signed-in retry", async () => {
  const key = `plan-save-${crypto.randomUUID()}`;
  const saved = await guestSave("", key);
  const other = { ...await accountWithHandle("other"), cookie: saved.cookie };
  const separate = await save(other, "", key);
  const { plan, created } = await separate.json();
  expect(created).toBe(true);
  expect(plan.plan.id).not.toBe(saved.id);
  expect(memoryPlanHostUserId(saved.id)).toBeNull();

  const owner = { ...await accountWithHandle("owner"), cookie: saved.cookie };
  expect((await claimFor(saved.id, owner)).status).toBe(200);
  expect(await (await save(other, "", key)).json()).toMatchObject({ created: false, plan: { plan: { id: plan.plan.id } } });
  expect(memoryPlanHostUserId(saved.id)).toBe("user-owner");
});

it("gives a Plan saved with no account only to an account whose person asked for that Plan", async () => {
  const saved = await guestSave();
  const other = await guestSave();
  const account = { ...signedInAs("user-flatmate"), cookie: saved.cookie };
  // Another person signs in on the same browser and opens the Plan. Nobody asked, so nothing moves.
  for (const keep of [null, other.id]) {
    const unasked = await claimFor(saved.id, account, keep);
    expect([unasked.status, (await unasked.json()).code]).toEqual([428, "PLAN_ACCOUNT_CLAIM_ASK"]);
  }
  expect(memoryPlanHostUserId(saved.id)).toBeNull();
  // An ask whose body is past the size limit is refused before it is read, and takes nothing.
  const oversized = await CLAIM(new Request(`http://localhost/api/plans/${saved.id}/session`, {
    method: "PUT", headers: account, body: JSON.stringify({ keep: saved.id, padding: "x".repeat(64 * 1024) }),
  }), at(saved.id));
  expect([oversized.status, (await oversized.json()).code]).toEqual([413, "PAYLOAD_TOO_LARGE"]);
  expect(memoryPlanHostUserId(saved.id)).toBeNull();
  expect((await cancel(saved.id, { cookie: saved.cookie })).status).toBe(200);
  expect((await claimFor(saved.id, account)).status).toBe(200);
  expect(memoryPlanHostUserId(saved.id)).toBe("user-flatmate");

  // A seat from before seats carried accounts still goes to the account that opens its Plan.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-07-11T12:00:00.000Z"));
  const old = await planStore().create({ title: "Old", creatorName: "Host", startTime: "2026-07-11T17:30:00.000Z", stops: [{ venueId: "venue-xjf3n0", venueName: "First stop" }, { venueId: "venue-16pnwmm", venueName: "Second stop" }] }, { idempotencyKey: `old-${crypto.randomUUID()}` });
  if (!old.ok) throw new Error("Plan fixture failed");
  const oldSeat = { ...signedInAs("user-old-host"), cookie: `${planMemberCookieName(old.plan.plan.id)}=${old.memberToken}` };
  expect(await (await claimFor(old.plan.plan.id, oldSeat, null)).json()).toEqual({ claimed: true, role: "host" });
});

it("caps Plans with no account for one browser and for one address by the hour and by the day, and charges only a new Plan", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-01-04T12:00:00.000Z"));
  // The route's own limit of saves a minute is a different rule, so each save here has its own minute.
  const nextMinute = () => vi.setSystemTime(Date.now() + 61_000);
  const browser = await guestSave();
  const deviceCookie = browser.cookie.split("; ").find((cookie) => cookie.startsWith("pubmax_guest="))!;
  const lastKey = `plan-save-${crypto.randomUUID()}`;
  let last = browser;
  for (let saves = 1; saves < GUEST_PLAN_DEVICE_LIMIT; saves += 1) {
    nextMinute();
    last = await guestSave(deviceCookie, saves === GUEST_PLAN_DEVICE_LIMIT - 1 ? lastKey : undefined);
    expect(last.response.status).toBe(201);
  }
  nextMinute();
  const refused = await guestSave(deviceCookie);
  expect(refused.response.status).toBe(429);
  expect(refused.body.code).toBe("PLAN_GUEST_RATE_LIMITED");
  expect(refused.response.headers.get("set-cookie")).toBeNull();

  // A save whose answer was lost is sent again with its key. A full limit still answers it, and that frees no place.
  nextMinute();
  const replayed = await guestSave(deviceCookie, lastKey);
  expect([replayed.response.status, replayed.id, replayed.body.created]).toEqual([201, last.id, false]);
  nextMinute();
  expect((await guestSave(deviceCookie)).body.code).toBe("PLAN_GUEST_RATE_LIMITED");

  // A refused save uses no place. Other browsers on the address fill the hour.
  for (let saves = GUEST_PLAN_DEVICE_LIMIT; saves < GUEST_PLAN_ADDRESS_LIMIT; saves += 1) {
    nextMinute();
    expect((await guestSave("", undefined, "not a time")).response.status).toBe(400);
    expect((await guestSave()).response.status).toBe(201);
  }
  nextMinute();
  expect((await guestSave()).body.code).toBe("PLAN_GUEST_RATE_LIMITED");

  // A new hour frees the hour's places. The address then fills its day, far below the limit everyone shares.
  vi.setSystemTime(Date.now() + GUEST_PLAN_ADDRESS_WINDOW_MS);
  for (let saves = GUEST_PLAN_ADDRESS_LIMIT; saves < GUEST_PLAN_ADDRESS_DAY_LIMIT; saves += 1) {
    nextMinute();
    expect((await guestSave()).response.status).toBe(201);
  }
  nextMinute();
  expect((await guestSave()).body.code).toBe("PLAN_GUEST_RATE_LIMITED");
  expect(GUEST_PLAN_ADDRESS_DAY_LIMIT * 10).toBeLessThanOrEqual(GUEST_PLAN_SITE_LIMIT);
  expect((await save(await accountWithHandle("bank_host"))).status).toBe(201);
});

it("stops Plans with no account for everyone once the day's shared limit is full, and still saves for an account", async () => {
  for (let saves = 0; saves < GUEST_PLAN_SITE_LIMIT; saves += 1) {
    expect(await reserveRateLimit("plan-guest-create:site", GUEST_PLAN_SITE_LIMIT, GUEST_PLAN_SITE_WINDOW_MS)).not.toBeNull();
  }
  const refused = await guestSave();
  expect([refused.response.status, refused.body.code]).toEqual([429, "PLAN_GUEST_RATE_LIMITED"]);
  expect((await save(await accountWithHandle("bank_host"))).status).toBe(201);
});

it("stops answering for a Plan that no account took, a few days after its night", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const saved = new Date("2027-01-04T12:00:00.000Z");
  vi.setSystemTime(saved);
  const night = saved.getTime() + 2 * DAY_MS;
  const unclaimed = await guestSave("", undefined, new Date(night).toISOString());
  vi.setSystemTime(Date.now() + 61_000);
  const taken = await guestSave("", undefined, new Date(night).toISOString());
  expect((await claimFor(taken.id, { ...signedInAs("user-first"), cookie: taken.cookie })).status).toBe(200);

  vi.setSystemTime(night + GUEST_PLAN_LIFE_DAYS * DAY_MS);
  expect((await planStore().read(unclaimed.id)).status).toBe("found");

  const link = await planInviteToken(unclaimed.id);
  vi.setSystemTime(night + GUEST_PLAN_LIFE_DAYS * DAY_MS + 1);
  expect((await planStore().read(unclaimed.id)).status).toBe("expired");
  expect((await READ(new Request(`http://localhost/api/plans/${unclaimed.id}`, { headers: { cookie: unclaimed.cookie } }), at(unclaimed.id))).status).toBe(404);
  // Its seat and its link stop with it, so no other store answers for the Plan.
  expect((await cancel(unclaimed.id, { cookie: unclaimed.cookie })).ok).toBe(false);
  expect((await claimFor(unclaimed.id, { ...signedInAs("user-late"), cookie: unclaimed.cookie })).status).toBe(403);
  expect(await resolvePlanIdByInviteToken(link.ok ? link.inviteToken : null)).toEqual({ ok: true, planId: null, expired: true });
  expect((await planStore().read(taken.id)).status).toBe("found");
});
