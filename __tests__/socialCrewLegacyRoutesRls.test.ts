import { readdirSync } from "node:fs";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { defined } from "@/__tests__/helpers/defined";

vi.mock("server-only", () => ({}));
const pushEffects = vi.hoisted(() => ({
  tasks: [] as Promise<unknown>[],
  send: vi.fn(async (tokens: readonly string[], _payload: { body: string }) => tokens.map(token => ({ token, status: "sent" as const }))),
}));
vi.mock("next/server", async original => ({ ...await original<typeof import("next/server")>(), after: (task: Promise<unknown>) => { pushEffects.tasks.push(task); } }));
vi.mock("@/lib/pushProvider", async original => ({ ...await original<typeof import("@/lib/pushProvider")>(), selectPushProvider: () => ({ send: pushEffects.send }) }));
vi.mock("@/lib/pintDrops", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/pintDrops")>();
  return { ...actual, isLimited: async () => false };
});

const ROOT = process.cwd();
const MIGRATIONS = join(ROOT, "supabase/migrations");
const V1_RELEASE_NAME = "20260806035204_0070_v1_release_security.sql";
const PLAN_ID = "67676767-6767-4767-8767-676767676767";
const HOST_MEMBER_ID = "68686868-6868-4868-8868-686868686868";
const HOST_TOKEN = "host-route-token";
const ROUTE = [
  { venueId: "venue-1f5ygjb" },
  { venueId: "venue-xjf3n0" },
  { venueId: "venue-3h52h" },
];

type Session = {
  sqlFile(path: string): void;
  sql(statement: string): { ok: boolean; out: string; err: string };
  reloadPostgrestSchema(): Promise<void>;
  stop(): Promise<void>;
  restBaseUrl: string;
  serviceRoleKey: string;
};
type Handler = (request: Request, context: { params: Promise<Record<string, string>> }) => Promise<Response>;

let session: Session | null = null;
const previousEnv: Record<string, string | undefined> = {};
let handlers: Record<string, Handler> = {};
const nativeFetch = globalThis.fetch;

const context = (values: Record<string, string>) => ({ params: Promise.resolve(values) });

function request(path: string, options: {
  token?: string;
  key?: string;
  body?: Record<string, unknown>;
  method?: string;
} = {}): Request {
  const headers = new Headers({ "content-type": "application/json" });
  if (options.token) headers.set("authorization", `Bearer ${options.token}`);
  if (options.key) headers.set("idempotency-key", options.key);
  return new Request(`http://localhost${path}`, {
    method: options.method ?? "POST",
    headers,
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  });
}

beforeAll(async () => {
  // @ts-expect-error Session harness is an executable MJS helper without declarations.
  const { startRlsSession } = await import("../scripts/rls/session-harness.mjs") as {
    startRlsSession(): Promise<Session>;
  };
  session = await startRlsSession();
  for (const name of readdirSync(MIGRATIONS)
    .filter((candidate) => candidate.endsWith(".sql") && candidate > V1_RELEASE_NAME)
    .sort()) {
    session.sqlFile(join(MIGRATIONS, name));
  }
  await session.reloadPostgrestSchema();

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
  ]) previousEnv[name] = process.env[name];
  process.env.SUPABASE_URL = session.restBaseUrl;
  process.env.SUPABASE_SERVICE_ROLE_KEY = session.serviceRoleKey;
  process.env.PLAN_MEMBER_TOKEN_SALT = "route-proof-plan-member-salt";
  process.env.PLAN_INVITE_TOKEN_SALT = "route-proof-plan-invite-salt";
  process.env.PLAN_IDEMPOTENCY_SECRET = "route-proof-idempotency-secret-32-bytes";
  process.env.RATE_LIMIT_SALT = "route-proof-rate-limit-secret-32-bytes";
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
  it("sends a start alert only when accepting a proposal changes the first stop", async () => {
    const db = defined(session);
    const hash = (await import("@/lib/planStore")).hashPlanMemberToken;
    const hostTokens = ["start-proof-host-one", "start-proof-host-two"];
    const user = "a0000000-0000-4000-8000-000000000077";
    const sessionId = "d0000000-0000-4000-8000-000000000077";
    const ids = ["c0000000-0000-4000-8000-000000000071", "c0000000-0000-4000-8000-000000000072"];
    const members = ["c0000000-0000-4000-8000-000000000073", "c0000000-0000-4000-8000-000000000074"];
    const seeded = db.sql(`insert into auth.users(id) values ('${user}');
      insert into auth.sessions(id,user_id) values ('${sessionId}','${user}');
      insert into public.plan_push_owners(token_hash,token,platform,user_id,session_id,sequence) values ('test-web-hash','test-web-device','web','${user}','${sessionId}',1);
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
      await Promise.all(pushEffects.tasks.splice(0));
      const firstStop = db.sql(`select venue_id from public.plan_stops where plan_id='${planId}' order by position limit 1`);
      expect(firstStop.ok, firstStop.err).toBe(true);
      expect(firstStop.out).toBe(index === 0 ? "venue-xjf3n0" : "venue-1f5ygjb");
      const replay = await defined(handlers.decide)(request(`/api/plans/${planId}/proposals/${proposal.proposal.id}/decision`, {
        token: hostTokens[index]!, key: `start-decision-${index}`, body: { decision: "accepted" },
      }), context({ id: planId, proposalId: proposal.proposal.id }));
      expect(replay.status).toBe(200);
      await Promise.all(pushEffects.tasks.splice(0));
    }
    const startPushes = pushEffects.send.mock.calls.filter(([, payload]) => payload.body.startsWith("Start moved"));
    expect(startPushes).toHaveLength(1);
    expect(startPushes[0]?.[0]).toEqual(["test-web-device"]);
  });

  it("runs invite, constraint, proposal, vote, and join lifecycles through PostgREST", async () => {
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
});
