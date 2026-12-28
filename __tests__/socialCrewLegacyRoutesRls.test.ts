import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { startRlsSession, type RlsSession } from "../scripts/rls/session-harness.mjs";
import { defined } from "@/__tests__/helpers/defined";

vi.mock("@/lib/planStore", async (original) => (await import("./helpers/planSeatAccount")).seatsActForTheirHolder(await original<typeof import("@/lib/planStore")>()));
vi.mock("@/lib/planSeatAccount.server", async (original) => (await import("./helpers/planSeatAccount")).seatsDoEveryWrite(await original<typeof import("@/lib/planSeatAccount.server")>()));
vi.mock("@/lib/authServer", async (original) => ({
  ...await original<typeof import("@/lib/authServer")>(),
  verifyCallerAuth: async (request: Request) => {
    const id = request.headers.get("x-test-account");
    return id ? { status: "verified", identity: { id, email: null, createdAt: null } } : { status: "absent" };
  },
}));
const pushEffects = vi.hoisted(() => ({
  tasks: [] as (Promise<unknown> | (() => Promise<unknown>))[],
  send: vi.fn(async (subscription: { endpoint: string }, payload: string) => ({ statusCode: subscription.endpoint && payload ? 201 : 400 })),
}));
vi.mock("next/server", async original => ({ ...await original<typeof import("next/server")>(), after: (task: Promise<unknown> | (() => Promise<unknown>)) => { pushEffects.tasks.push(task); } }));
vi.mock("web-push", () => ({ sendNotification: pushEffects.send }));

const PLAN_ID = "67676767-6767-4767-8767-676767676767";
const HOST_MEMBER_ID = "68686868-6868-4868-8868-686868686868";
const HOST_TOKEN = "host-route-token";
const ROUTE = [
  { venueId: "venue-1f5ygjb" },
  { venueId: "venue-xjf3n0" },
  { venueId: "venue-3h52h" },
];

type Handler = (request: Request, context: { params: Promise<Record<string, string>> }) => Promise<Response>;

let session: RlsSession | null = null;
const previousEnv: Record<string, string | undefined> = {};
let handlers: Record<string, Handler> = {};
const nativeFetch = globalThis.fetch;

const context = (values: Record<string, string>) => ({ params: Promise.resolve(values) });
async function finishPushes() {
  for (const task of pushEffects.tasks.splice(0)) await (typeof task === "function" ? task() : task);
}

function request(path: string, options: {
  token?: string;
  account?: string;
  key?: string;
  body?: Record<string, unknown>;
  method?: string;
} = {}): Request {
  const headers = new Headers({ "content-type": "application/json" });
  if (options.token) headers.set("authorization", `Bearer ${options.token}`);
  if (options.account) headers.set("x-test-account", options.account);
  if (options.key) headers.set("idempotency-key", options.key);
  return new Request(`http://localhost${path}`, {
    method: options.method ?? "POST",
    headers,
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  });
}

beforeAll(async () => {
  session = await startRlsSession();

  if (!session.restBaseUrl || !session.serviceRoleKey) {
    throw new Error("RLS session did not expose its PostgREST service-role boundary.");
  }
  for (const name of [
    "SUPABASE_URL",
    "SUPABASE_SERVICE_ROLE_KEY",
    "PLAN_MEMBER_TOKEN_SALT",
    "PLAN_INVITE_TOKEN_SALT",
    "PLAN_IDEMPOTENCY_SECRET",
    "RATE_LIMIT_SALT",
    "NEXT_PUBLIC_VAPID_PUBLIC_KEY",
    "VAPID_PRIVATE_KEY",
  ]) previousEnv[name] = process.env[name];
  process.env.SUPABASE_URL = session.restBaseUrl;
  process.env.SUPABASE_SERVICE_ROLE_KEY = session.serviceRoleKey;
  process.env.PLAN_MEMBER_TOKEN_SALT = "route-proof-plan-member-salt";
  process.env.PLAN_INVITE_TOKEN_SALT = "route-proof-plan-invite-salt";
  process.env.PLAN_IDEMPOTENCY_SECRET = "route-proof-idempotency-secret-32-bytes";
  process.env.RATE_LIMIT_SALT = "route-proof-rate-limit-secret-32-bytes";
  process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY = "synthetic-public-key";
  process.env.VAPID_PRIVATE_KEY = "synthetic-private-key";
  globalThis.fetch = (input, init) => {
    const rawUrl = input instanceof Request ? input.url : String(input);
    const rewrittenUrl = rawUrl.replace(`${session!.restBaseUrl}/rest/v1`, session!.restBaseUrl);
    const rewrittenInput = input instanceof Request
      ? new Request(rewrittenUrl, input)
      : rewrittenUrl;
    return nativeFetch(rewrittenInput, init);
  };

  const [
    planRoute,
    inviteRoute,
    inviteMemberRoute,
    joinRoute,
    constraintRoute,
    resolveRoute,
    proposalRoute,
    voteRoute,
    decisionRoute,
    planStore,
  ] = await Promise.all([
    import("@/app/api/plans/[id]/route"),
    import("@/app/api/plans/[id]/invites/route"),
    import("@/app/api/plans/[id]/invites/[inviteId]/route"),
    import("@/app/api/plans/[id]/join/route"),
    import("@/app/api/plans/[id]/constraints/route"),
    import("@/app/api/plans/[id]/constraints/[constraintId]/resolve/route"),
    import("@/app/api/plans/[id]/proposals/route"),
    import("@/app/api/plans/[id]/proposals/[proposalId]/votes/route"),
    import("@/app/api/plans/[id]/proposals/[proposalId]/decision/route"),
    import("@/lib/planStore"),
  ]);
  handlers = {
    readPlan: planRoute.GET as Handler,
    createInvite: inviteRoute.POST as Handler,
    revokeInvite: inviteMemberRoute.DELETE as Handler,
    join: joinRoute.POST as Handler,
    addConstraint: constraintRoute.POST as Handler,
    resolveConstraint: resolveRoute.POST as Handler,
    createProposal: proposalRoute.POST as Handler,
    vote: voteRoute.POST as Handler,
    decide: decisionRoute.POST as Handler,
  };

  const seeded = session.sql(`
    insert into public.plans(id,title,start_time,status,route_revision)
      values('${PLAN_ID}','Route-backed legacy night',now()+interval '4 hours','ready',1);
    insert into public.plan_stops(plan_id,venue_id,venue_name,position) values
      ('${PLAN_ID}','venue-1f5ygjb','Venue One',0),
      ('${PLAN_ID}','venue-xjf3n0','Venue Two',1),
      ('${PLAN_ID}','venue-3h52h','Venue Three',2);
    insert into public.plan_crew_members(
      id,plan_id,name,token_hash,status,joined_at,updated_at,can_collaborate
    ) values(
      '${HOST_MEMBER_ID}','${PLAN_ID}','Host','${planStore.hashPlanMemberToken(HOST_TOKEN)}',
      'in',now(),now(),true
    )
  `);
  if (!seeded.ok) throw new Error(`Could not seed legacy route proof: ${seeded.err}`);
  // A cluster boot plus the migration chain shares the host with other
  // Postgres suites under `npm run test:rls`; 120s timed out there. Same 180s
  // ceiling as vitest.config.mts and every other Postgres-backed beforeAll.
}, 180_000);

afterAll(async () => {
  globalThis.fetch = nativeFetch;
  for (const [name, value] of Object.entries(previousEnv)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  await session?.stop();
}, 30_000);

describe("legacy Plan HTTP routes against production-order migrations", () => {
  it("sends Crew requests and invitations to web subscribers with Crew links", async () => {
    if (!session) throw new Error("RLS session unavailable");
    const users = ["a0000000-0000-4000-8000-000000000101", "a0000000-0000-4000-8000-000000000102"];
    const profiles = ["b0000000-0000-4000-8000-000000000101", "b0000000-0000-4000-8000-000000000102"];
    const accounts = ["c0000000-0000-4000-8000-000000000101", "c0000000-0000-4000-8000-000000000102"];
    const sessions = ["d0000000-0000-4000-8000-000000000101", "d0000000-0000-4000-8000-000000000102"];
    const plan = "e0000000-0000-4000-8000-000000000101";
    const planMember = "e0000000-0000-4000-8000-000000000102";
    const crew = "e0000000-0000-4000-8000-000000000103";
    const crewMember = "e0000000-0000-4000-8000-000000000104";
    const invite = "e0000000-0000-4000-8000-000000000105";
    const encode = (await import("@/lib/webPushSubscription")).encodeWebPushSubscription;
    const tokens = ["host", "guest"].map(label => encode({ endpoint: `https://fcm.googleapis.com/fcm/send/crew-${label}`, keys: { p256dh: "test-public-key", auth: "test-auth-key" } }));
    if (tokens.some(token => !token)) throw new Error("Could not encode synthetic subscriptions");
    const seeded = session.sql(`insert into auth.users(id) values ('${users[0]}'),('${users[1]}');
      insert into auth.sessions(id,user_id) values ('${sessions[0]}','${users[0]}'),('${sessions[1]}','${users[1]}');
      insert into public.profiles(id,user_id,handle) values ('${profiles[0]}','${users[0]}','crew_host_test'),('${profiles[1]}','${users[1]}','crew_guest_test');
      insert into public.private_social_accounts(id,clerk_user_id,supabase_user_id,profile_id) values ('${accounts[0]}','clerk-crew-test-host','${users[0]}','${profiles[0]}'),('${accounts[1]}','clerk-crew-test-guest','${users[1]}','${profiles[1]}');
      insert into public.adult_self_assertions(user_id) values ('${users[0]}'),('${users[1]}');
      insert into public.follows(follower_id,followee_id) values ('${profiles[0]}','${profiles[1]}'),('${profiles[1]}','${profiles[0]}');
      insert into public.plan_push_owners(token_hash,token,platform,user_id,session_id,sequence) values ('crew-host-hash','${tokens[0]}','web','${users[0]}','${sessions[0]}',1),('crew-guest-hash','${tokens[1]}','web','${users[1]}','${sessions[1]}',1);
      insert into public.plans(id,title,start_time,status,social_owner_account_id) values ('${plan}','Crew test',now()+interval '4 hours','ready','${accounts[0]}');
      insert into public.plan_stops(plan_id,venue_id,venue_name,position) values ('${plan}','venue-1f5ygjb','The Bohemia',0);
      insert into public.plan_crew_members(id,plan_id,name,token_hash,status,user_id,joined_at,updated_at,can_collaborate,social_account_id)
        values ('${planMember}','${plan}','Host','${"c".repeat(64)}','in','${users[0]}',now(),now(),true,'${accounts[0]}');
      insert into public.social_crews(id,plan_id,owner_account_id,visibility) values ('${crew}','${plan}','${accounts[0]}','private');
      insert into public.social_crew_members(id,crew_id,social_account_id,plan_member_id,role,state) values ('${crewMember}','${crew}','${accounts[0]}','${planMember}','owner','active');
      insert into public.social_crew_invitations(id,crew_id,target_account_id,invited_by_member_id,expires_at) values ('${invite}','${crew}','${accounts[1]}','${crewMember}',now()+interval '1 hour');`);
    expect(seeded.ok, seeded.err).toBe(true);
    const { deferCrewInvitationPush, deferCrewJoinNotice } = await import("@/lib/crewJoinNotice.server");
    pushEffects.send.mockClear();
    deferCrewJoinNotice(async () => ({ kind: "crew_join_request", recipientHandle: "crew_host_test", actorHandle: "crew_guest_test", crewId: crew, crewTitle: "Crew test", eventId: "e0000000-0000-4000-8000-000000000106" }), "https://pubmaxxing.com");
    await finishPushes();
    deferCrewInvitationPush(profiles[0]!, profiles[1]!, crew, invite);
    await finishPushes();
    const sent = pushEffects.send.mock.calls.map(([subscription, payload]) => ({ endpoint: subscription.endpoint, data: (JSON.parse(payload) as { data: { kind: string; url: string } }).data }));
    expect(sent).toHaveLength(2);
    expect(sent).toEqual(expect.arrayContaining([
      expect.objectContaining({ endpoint: "https://fcm.googleapis.com/fcm/send/crew-host", data: expect.objectContaining({ kind: "crew_join_request", url: expect.stringContaining(crew) }) }),
      expect.objectContaining({ endpoint: "https://fcm.googleapis.com/fcm/send/crew-guest", data: expect.objectContaining({ kind: "crew_invitation", url: expect.stringContaining(crew) }) }),
    ]));
  });

  it("excludes blocked, muted and opted-out members without spending the alert limit", async () => {
    if (!session) throw new Error("RLS session unavailable");
    const plan = "c0000000-0000-4000-8000-000000000091";
    const users = [1, 2, 3, 4, 5].map(n => `a0000000-0000-4000-8000-${String(910 + n).padStart(12, "0")}`);
    const profiles = [1, 2, 3, 4, 5].map(n => `b0000000-0000-4000-8000-${String(910 + n).padStart(12, "0")}`);
    const members = [1, 2, 3, 4, 5].map(n => `c0000000-0000-4000-8000-${String(910 + n).padStart(12, "0")}`);
    const sessions = [1, 2, 3, 4, 5].map(n => `d0000000-0000-4000-8000-${String(910 + n).padStart(12, "0")}`);
    const encode = (await import("@/lib/webPushSubscription")).encodeWebPushSubscription;
    const token = (label: string) => {
      const value = encode({ endpoint: `https://fcm.googleapis.com/fcm/send/${label}`, keys: { p256dh: "test-public-key", auth: "test-auth-key" } });
      if (!value) throw new Error("Could not encode synthetic subscription");
      return value;
    };
    const seeded = session.sql(`insert into auth.users(id) values ${users.map(user => `('${user}')`).join(",")};
      insert into auth.sessions(id,user_id) values ${users.map((user, i) => `('${sessions[i]}','${user}')`).join(",")};
      insert into public.profiles(id,user_id,handle) values ${users.map((user, i) => `('${profiles[i]}','${user}','alert_test_${i}')`).join(",")};
      insert into public.plans(id,title,start_time,status,route_revision) values ('${plan}','Guard test',now()+interval '4 hours','ready',1);
      insert into public.plan_stops(plan_id,venue_id,venue_name,position) values ('${plan}','venue-1f5ygjb','The Bohemia',0);
      insert into public.plan_crew_members(id,plan_id,name,token_hash,status,joined_at,updated_at,can_collaborate,user_id) values
        ${users.map((user, i) => `('${members[i]}','${plan}','Member ${i}','${String(i + 1).repeat(64)}','in',now()+interval '${i} seconds',now(),true,'${user}')`).join(",")};
      insert into public.social_blocks(blocker_profile_id,blocked_profile_id) values ('${profiles[1]}','${profiles[0]}');
      insert into public.social_mutes(muter_profile_id,muted_profile_id) values ('${profiles[2]}','${profiles[0]}');
      insert into public.plan_push_owners(token_hash,token,platform,user_id,session_id,sequence) values
        ('blocked-hash','${token("blocked")}','web','${users[1]}','${sessions[1]}',1),
        ('muted-hash','${token("muted")}','web','${users[2]}','${sessions[2]}',1);`);
    expect(seeded.ok, seeded.err).toBe(true);
    const { deferPlanEditNotice } = await import("@/lib/planCrewAlerts.server");
    pushEffects.send.mockClear();
    for (let i = 0; i < 6; i++) {
      expect(session.sql(`update public.plans set start_time=start_time+interval '1 minute' where id='${plan}'`).ok).toBe(true);
      deferPlanEditNotice(plan);
      await finishPushes();
    }
    expect(pushEffects.send).not.toHaveBeenCalled();
    const enabled = session.sql(`insert into public.plan_push_owners(token_hash,token,platform,user_id,session_id,sequence)
      values ('allowed-hash','${token("allowed")}','web','${users[4]}','${sessions[4]}',1)`);
    expect(enabled.ok, enabled.err).toBe(true);
    deferPlanEditNotice(plan);
    await finishPushes();
    expect(pushEffects.send).toHaveBeenCalledTimes(1);
    expect(pushEffects.send.mock.calls[0]![0].endpoint).toBe("https://fcm.googleapis.com/fcm/send/allowed");
  });

  it("batches host pushes when guests change their Going RSVP", async () => {
    if (!session) throw new Error("RLS session unavailable");
    const planId = "c0000000-0000-4000-8000-000000000081";
    const hostId = "c0000000-0000-4000-8000-000000000082";
    const user = "a0000000-0000-4000-8000-000000000081";
    const guestUser = "a0000000-0000-4000-8000-000000000082";
    const sessionId = "d0000000-0000-4000-8000-000000000081";
    const invite = "a".repeat(32);
    const endpoint = "https://fcm.googleapis.com/fcm/send/host-synthetic";
    const webToken = (await import("@/lib/webPushSubscription")).encodeWebPushSubscription({ endpoint, keys: { p256dh: "test-public-key", auth: "test-auth-key" } });
    if (!webToken) throw new Error("Could not encode synthetic subscription");
    const hash = (await import("@/lib/planStore")).hashPlanMemberToken("host-rsvp-token");
    const seeded = session.sql(`insert into auth.users(id) values ('${user}'),('${guestUser}');
      insert into public.profiles(user_id,handle) values ('${guestUser}','rsvp_guest');
      insert into auth.sessions(id,user_id) values ('${sessionId}','${user}');
      insert into public.plan_push_owners(token_hash,token,platform,user_id,session_id,sequence) values ('host-rsvp-hash','${webToken}','web','${user}','${sessionId}',1);
      insert into public.plans(id,title,start_time,status,route_revision,invite_token) values ('${planId}','Host RSVP',now()+interval '4 hours','ready',1,'${invite}');
      insert into public.plan_stops(plan_id,venue_id,venue_name,position) values ('${planId}','venue-1f5ygjb','The Bohemia',0);
      insert into public.plan_crew_members(id,plan_id,name,token_hash,status,joined_at,updated_at,can_collaborate,user_id) values ('${hostId}','${planId}','Host','${hash}','in',now(),now(),true,'${user}');`);
    expect(seeded.ok, seeded.err).toBe(true);
    const handler = (await import("@/app/api/invite/[token]/rsvp/route")).POST;
    pushEffects.send.mockClear();
    for (const status of ["going", "maybe", "going"]) {
      const response = await handler(request(`/api/invite/${invite}/rsvp`, { account: guestUser, body: { status } }), { params: Promise.resolve({ token: invite }) });
      expect(response.status).toBe(200);
      await finishPushes();
    }
    expect(pushEffects.send).toHaveBeenCalledTimes(1);
    const [subscription, payload] = pushEffects.send.mock.calls[0]!;
    expect(subscription.endpoint).toBe(endpoint);
    expect(JSON.parse(payload)).toMatchObject({ data: { kind: "host_rsvp", url: `/plan/${planId}` } });
  });

  it("sends a start alert only when accepting a proposal changes the first stop", async () => {
    if (!session) throw new Error("RLS session unavailable");
    const db = session;
    const hash = (await import("@/lib/planStore")).hashPlanMemberToken;
    const hostTokens = ["start-proof-host-one", "start-proof-host-two"];
    const user = "a0000000-0000-4000-8000-000000000077";
    const sessionId = "d0000000-0000-4000-8000-000000000077";
    const endpoint = "https://fcm.googleapis.com/fcm/send/pubmax-synthetic";
    const webToken = (await import("@/lib/webPushSubscription")).encodeWebPushSubscription({ endpoint, keys: { p256dh: "test-public-key", auth: "test-auth-key" } });
    if (!webToken) throw new Error("Could not encode synthetic subscription");
    const ids = ["c0000000-0000-4000-8000-000000000071", "c0000000-0000-4000-8000-000000000072"];
    const members = ["c0000000-0000-4000-8000-000000000073", "c0000000-0000-4000-8000-000000000074"];
    const seeded = db.sql(`insert into auth.users(id) values ('${user}');
      insert into auth.sessions(id,user_id) values ('${sessionId}','${user}');
      insert into public.plan_push_owners(token_hash,token,platform,user_id,session_id,sequence) values ('test-web-hash','${webToken}','web','${user}','${sessionId}',1);
      insert into public.plans(id,title,start_time,status,route_revision) values
        ('${ids[0]}','Changed',now()+interval '4 hours','ready',1), ('${ids[1]}','Unchanged',now()+interval '4 hours','ready',1);
      insert into public.plan_stops(plan_id,venue_id,venue_name,position) values
        ('${ids[0]}','venue-1f5ygjb','The Bohemia',0), ('${ids[0]}','venue-xjf3n0','Arnos Arms',1),
        ('${ids[1]}','venue-1f5ygjb','The Bohemia',0), ('${ids[1]}','venue-xjf3n0','Arnos Arms',1);
      insert into public.plan_crew_members(id,plan_id,name,token_hash,status,joined_at,updated_at,can_collaborate,user_id) values
        ('${members[0]}','${ids[0]}','Host','${hash(hostTokens[0]!)}','in',now(),now(),true,null),
        ('${members[1]}','${ids[1]}','Host','${hash(hostTokens[1]!)}','in',now(),now(),true,null),
        ('c0000000-0000-4000-8000-000000000075','${ids[0]}','Guest','${"a".repeat(64)}','in',now()+interval '1 second',now(),true,'${user}'),
        ('c0000000-0000-4000-8000-000000000076','${ids[1]}','Guest','${"b".repeat(64)}','in',now()+interval '1 second',now(),true,'${user}');`);
    expect(seeded.ok, seeded.err).toBe(true);
    pushEffects.send.mockClear();
    for (const [index, planId] of ids.entries()) {
      const stops = index === 0 ? [ROUTE[1], ROUTE[0]] : [ROUTE[0], ROUTE[1]];
      const proposalResponse = await defined(handlers.createProposal)(request(`/api/plans/${planId}/proposals`, {
        token: hostTokens[index]!, key: `start-proposal-${index}`,
        body: { reason: "Choose the route", expectedRouteRevision: 1, stops, resolvedConstraintIds: [] },
      }), context({ id: planId }));
      expect(proposalResponse.status).toBe(201);
      const proposal = await proposalResponse.json() as { proposal: { id: string } };
      const decision = await defined(handlers.decide)(request(`/api/plans/${planId}/proposals/${proposal.proposal.id}/decision`, {
        token: hostTokens[index]!, key: `start-decision-${index}`, body: { decision: "accepted" },
      }), context({ id: planId, proposalId: proposal.proposal.id }));
      expect(decision.status).toBe(200);
      await finishPushes();
      const firstStop = db.sql(`select venue_id from public.plan_stops where plan_id='${planId}' order by position limit 1`);
      expect(firstStop.ok, firstStop.err).toBe(true);
      expect(firstStop.out).toBe(index === 0 ? "venue-xjf3n0" : "venue-1f5ygjb");
      const replay = await defined(handlers.decide)(request(`/api/plans/${planId}/proposals/${proposal.proposal.id}/decision`, {
        token: hostTokens[index]!, key: `start-decision-${index}`, body: { decision: "accepted" },
      }), context({ id: planId, proposalId: proposal.proposal.id }));
      expect(replay.status).toBe(200);
      await finishPushes();
    }
    const startPushes = pushEffects.send.mock.calls.filter(([, payload]) => (JSON.parse(payload) as { body: string }).body === "Changed the start");
    expect(startPushes).toHaveLength(1);
    expect(startPushes[0]?.[0].endpoint).toBe(endpoint);
    const edit = await (await import("@/app/api/plans/[id]/route")).PATCH(
      request(`/api/plans/${ids[1]}`, { method: "PATCH", token: hostTokens[1], body: { expectedRouteRevision: 2, stops: [ROUTE[1], ROUTE[0]] } }),
      { params: Promise.resolve({ id: ids[1]! }) },
    );
    expect(edit.status).toBe(200);
    await finishPushes();
    expect(pushEffects.send.mock.calls.filter(([, payload]) => (JSON.parse(payload) as { body: string }).body === "Changed the start")).toHaveLength(2);
  });

  it("runs invite, constraint, proposal, vote, and join lifecycles through PostgREST", async () => {
    const guestUser = "a0000000-0000-4000-8000-000000000083";
    const seededGuest = session!.sql(`insert into auth.users(id) values ('${guestUser}');
      insert into public.profiles(user_id,handle) values ('${guestUser}','route_guest');`);
    expect(seededGuest.ok, seededGuest.err).toBe(true);
    const planContext = context({ id: PLAN_ID });
    const firstInviteResponse = await defined(handlers.createInvite)(
      request(`/api/plans/${PLAN_ID}/invites`, {
        token: HOST_TOKEN,
        key: "route-invite-revoke",
        body: { expiresInMinutes: 30 },
      }),
      planContext,
    );
    expect(firstInviteResponse.status).toBe(201);
    const firstInvite = await firstInviteResponse.json() as { invite: { id: string } };
    const revoked = await defined(handlers.revokeInvite)(
      request(`/api/plans/${PLAN_ID}/invites/${firstInvite.invite.id}`, {
        method: "DELETE",
        token: HOST_TOKEN,
        key: "route-invite-revoke-action",
        body: {},
      }),
      context({ id: PLAN_ID, inviteId: firstInvite.invite.id }),
    );
    expect(revoked.status).toBe(200);

    const secondInviteResponse = await defined(handlers.createInvite)(
      request(`/api/plans/${PLAN_ID}/invites`, {
        token: HOST_TOKEN,
        key: "route-invite-redeem",
        body: { expiresInMinutes: 30 },
      }),
      planContext,
    );
    expect(secondInviteResponse.status).toBe(201);
    const secondInvite = await secondInviteResponse.json() as { token: string };
    const invitedJoin = await defined(handlers.join)(
      request(`/api/plans/${PLAN_ID}/join`, {
        key: "route-invited-join",
        account: guestUser,
        body: { name: "Guest", inviteToken: secondInvite.token },
      }),
      planContext,
    );
    const guest = await invitedJoin.json() as { memberToken: string; collaborationAuthorized: boolean };
    expect(invitedJoin.status, JSON.stringify(guest)).toBe(200);
    expect(guest.collaborationAuthorized).toBe(true);

    const constraintResponse = await defined(handlers.addConstraint)(
      request(`/api/plans/${PLAN_ID}/constraints`, {
        token: guest.memberToken,
        key: "route-constraint-create",
        body: { kind: "accessibility", value: "Step-free required", priority: "required" },
      }),
      planContext,
    );
    expect(constraintResponse.status).toBe(201);
    const constraint = await constraintResponse.json() as { constraint: { id: string } };

    const proposalResponse = await defined(handlers.createProposal)(
      request(`/api/plans/${PLAN_ID}/proposals`, {
        token: guest.memberToken,
        key: "route-proposal-create",
        body: {
          reason: "Keep every stop step-free",
          expectedRouteRevision: 1,
          stops: ROUTE,
          resolvedConstraintIds: [],
        },
      }),
      planContext,
    );
    expect(proposalResponse.status).toBe(201);
    const proposal = await proposalResponse.json() as { proposal: { id: string } };

    const voted = await defined(handlers.vote)(
      request(`/api/plans/${PLAN_ID}/proposals/${proposal.proposal.id}/votes`, {
        token: guest.memberToken,
        key: "route-proposal-vote",
        body: { value: "approve" },
      }),
      context({ id: PLAN_ID, proposalId: proposal.proposal.id }),
    );
    expect(voted.status).toBe(201);

    const resolved = await defined(handlers.resolveConstraint)(
      request(`/api/plans/${PLAN_ID}/constraints/${constraint.constraint.id}/resolve`, {
        token: HOST_TOKEN,
        key: "route-constraint-resolve",
        body: {
          evidence: {
            proposalId: proposal.proposal.id,
            routeRevision: 1,
            sources: ROUTE.map((stop) => ({
              venueId: stop.venueId,
              sourceUrl: `https://evidence.example/${stop.venueId}`,
              publisher: "Venue",
              observedAt: new Date().toISOString(),
              note: "Checked",
            })),
          },
        },
      }),
      context({ id: PLAN_ID, constraintId: constraint.constraint.id }),
    );
    expect(resolved.status).toBe(200);

    const decided = await defined(handlers.decide)(
      request(`/api/plans/${PLAN_ID}/proposals/${proposal.proposal.id}/decision`, {
        token: HOST_TOKEN,
        key: "route-proposal-decision",
        body: { decision: "rejected" },
      }),
      context({ id: PLAN_ID, proposalId: proposal.proposal.id }),
    );
    expect(decided.status).toBe(200);

    const openJoin = await defined(handlers.join)(
      request(`/api/plans/${PLAN_ID}/join`, {
        key: "route-open-join",
        body: { name: "Reader" },
      }),
      planContext,
    );
    expect(openJoin.status).toBe(403);
    await expect(openJoin.json()).resolves.toMatchObject({ code: "PLAN_INVITE_REQUIRED" });

    const browserRead = await defined(handlers.readPlan)(
      request(`/api/plans/${PLAN_ID}`, { method: "GET", token: HOST_TOKEN }),
      planContext,
    );
    expect(browserRead.status).toBe(200);
    const browserPlan = await browserRead.json() as {
      plan: { id: string; title: string };
      crew: Array<{ id: string }>;
    };
    expect(browserPlan.plan).toMatchObject({ id: PLAN_ID, title: "Route-backed legacy night" });
    expect(browserPlan.crew).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: HOST_MEMBER_ID }),
    ]));
  });

  it("lists a member's Plan through PostgREST and never a stranger's or a removed member's", async () => {
    const host = "69696969-6969-4969-8969-696969696969";
    const stranger = "6a6a6a6a-6a6a-4a6a-8a6a-6a6a6a6a6a6a";
    const linked = session!.sql(`
      insert into auth.users (id) values ('${host}'), ('${stranger}') on conflict (id) do nothing;
      update public.plan_crew_members set user_id = '${host}' where id = '${HOST_MEMBER_ID}';
    `);
    if (!linked.ok) throw new Error(`Could not link the host account: ${linked.err}`);
    const { listOwnSavedPlans } = await import("@/lib/savedPlans.server");

    await expect(listOwnSavedPlans(host, 0)).resolves.toMatchObject({
      plans: [{ id: PLAN_ID, title: "Route-backed legacy night", stopCount: ROUTE.length, stops: ROUTE.map(() => ({ name: expect.any(String) })) }],
      total: 1,
    });
    const sealed = session!.sql(`
      insert into public.plan_presentation_settings (plan_id, mystery_enabled) values ('${PLAN_ID}', true)
      on conflict (plan_id) do update set mystery_enabled = true;
    `);
    if (!sealed.ok) throw new Error(`Could not make the plan a mystery: ${sealed.err}`);
    const mystery = await listOwnSavedPlans(host, 0);
    expect(mystery?.plans[0]).toMatchObject({ stopCount: ROUTE.length });
    expect(mystery?.plans[0]?.stops).toHaveLength(1);
    await expect(listOwnSavedPlans(stranger, 0)).resolves.toEqual({ plans: [], total: 0 });

    const { readVibesNights } = await import("@/lib/vibesNights.server");
    await expect(readVibesNights(host, false, Date.now())).resolves.toMatchObject([{ id: PLAN_ID, status: "hosting" }]);
    await expect(readVibesNights(stranger, false, Date.now())).resolves.toEqual([]);
    const removed = session!.sql(`update public.plan_crew_members set membership_revoked_at = now() where id = '${HOST_MEMBER_ID}';`);
    if (!removed.ok) throw new Error(`Could not remove the member: ${removed.err}`);
    await expect(listOwnSavedPlans(host, 0)).resolves.toEqual({ plans: [], total: 0 });
    await expect(readVibesNights(host, false, Date.now())).resolves.toEqual([]);
  });

});
