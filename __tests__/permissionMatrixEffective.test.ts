import { accountActivityPermissionCases } from "./helpers/accountActivityPermissionCases";
// The permission matrix, proved rather than probed.
//
// The live audit (2026-09-05, section 11) and the core-loop battle test (section
// 5) read the authorization surface with read-only probes. This file is the
// EFFECTIVE half: a throwaway PostgreSQL 16 cluster holding every migration in
// production order, PostgREST in front of it with real `anon` and
// `authenticated` roles, and the route handlers imported and called as three
// actors. Nothing here reaches a live Supabase project.
//
// THREE ACTORS AND TWO DOORS. The actors are anonymous, user A (alice, who owns
// everything private here) and user B (bob, an unrelated signed-in account).
// The two doors are the API route, which the app serves through its
// SERVICE-ROLE client and gates in code, and the table, which a browser holding
// a Supabase JWT could read through PostgREST and which RLS gates. A cell is
// asserted at both doors because the design says RLS is the second line and the
// route is the first, and a hole in either is a hole.
//
// WHAT IS DOUBLED, AND WHY. A keyless cluster has no GoTrue, so the bearer
// verification (`lib/authServer.ts`, a JWKS signature check) is the one seam
// replaced: a fixed bearer string names user A or user B and everything else is
// anonymous, which is the shape every route test in this tree uses. The
// moderator credential is NOT doubled: `ADMIN_TOKEN` is set for the process and
// the real `isModerator` gate decides. Account deletion's GoTrue admin call is
// stood in for by the SQL statement GoTrue itself runs (delete the auth.users
// row), so the `0078` trigger and the cascades are the real ones.
//

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { missingPostgresReason, startRlsSession, type RlsSession } from "../scripts/rls/session-harness.mjs";

import { billFixtureFile } from "./helpers/billFixture";
import { assertCrewChatEdits, CREW_CHAT_LINK } from "./helpers/crewChatPermissionCases";
import { completedPlanRecap } from "./helpers/planSeatPermissionCases";
import { assertPlanAlertSettingsPrivate, assertPriceAlertPreferencesPrivate } from "./helpers/pushAlertPermissionCases";
import { addLinkInvitePermissionCases } from "./helpers/addLinkInvitePermissionCases";
import { listingRsvpPermissionCases } from "./helpers/listingRsvpPermissionCases";
import { venueAreaPermissionCases } from "./helpers/venueAreaPermissionCases";
import { accountOutingPermissionCases } from "./helpers/accountOutingPermissionCases";
import { pubCostsPermissionCases } from "./helpers/pubCostsPermissionCases";
import { assertOnlineTablePrivacy } from "./helpers/messageOnlinePermissionCases";
import { defined } from "@/__tests__/helpers/defined";
import { AUTH_READ_COOKIE, mintAuthReadCredential } from "@/lib/authReadCredential.server";

vi.mock("@/lib/pintDrops", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/pintDrops")>();
  return { ...actual, isLimited: async () => false };
});

// The one doubled seam: who a bearer names. Two fixed strings stand in for the
// two accounts' Supabase access tokens; any other bearer (a Plan member token,
// an invite token, garbage) is anonymous to the identity layer, exactly as an
// unverifiable JWT is. Nothing else about identity is replaced.
const ACTORS = vi.hoisted(() => ({
  ALICE: "a0000000-0000-4000-8000-000000000001",
  BOB: "b0000000-0000-4000-8000-000000000002",
  CAROL: "c5000000-0000-4000-8000-000000000009",
  DAVE: "d5000000-0000-4000-8000-00000000000a",
  BEARER_ALICE: "pm-bearer-alice",
  BEARER_BOB: "pm-bearer-bob",
  BEARER_CAROL: "pm-bearer-carol",
  BEARER_DAVE: "pm-bearer-dave",
  // JWT-shaped, for doors that also bind the bearer's session id.
  SESSION_BEARER_ALICE: `pm.${Buffer.from(JSON.stringify({ sub: "a0000000-0000-4000-8000-000000000001", session_id: "a7000000-0000-4000-8000-000000000001" })).toString("base64url")}.alice`,
  SESSION_BEARER_DAVE: `pm.${Buffer.from(JSON.stringify({ sub: "d5000000-0000-4000-8000-00000000000a", session_id: "d7000000-0000-4000-8000-00000000000a" })).toString("base64url")}.dave`,
}));
vi.mock("@/lib/authServer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/authServer")>();
  const identityFor = (request: Request) => {
    const token = actual.bearerToken(request);
    if (token === ACTORS.BEARER_ALICE || token === ACTORS.SESSION_BEARER_ALICE) return { id: ACTORS.ALICE, email: null, createdAt: null };
    if (token === ACTORS.BEARER_BOB) return { id: ACTORS.BOB, email: null, createdAt: null };
    if (token === ACTORS.BEARER_CAROL) return { id: ACTORS.CAROL, email: null, createdAt: null };
    if (token === ACTORS.BEARER_DAVE || token === ACTORS.SESSION_BEARER_DAVE) return { id: ACTORS.DAVE, email: null, createdAt: null };
    return null;
  };
  return {
    ...actual,
    callerUserId: async (request: Request) => identityFor(request)?.id ?? null,
    callerAuthIdentity: async (request: Request) => identityFor(request),
    verifyCallerAuth: async (request: Request) => {
      const token = actual.bearerToken(request);
      if (!token) return { status: "absent" as const };
      const identity = identityFor(request);
      return identity
        ? { status: "verified" as const, identity }
        : { status: "invalid" as const };
    },
  };
});

// GoTrue's admin delete is a DELETE of the auth.users row; the cluster has no
// GoTrue, so the store seam runs that statement itself. What the test then
// proves is the real 0078 trigger and the real cascades, and that the route
// hands this seam the CALLER's id and never one from the body.
const deletion = vi.hoisted(() => ({
  run: null as null | ((userId: string) => "deleted" | "unavailable"),
  calls: [] as string[],
}));
vi.mock("@/lib/accountDeletion.server", () => ({
  deleteOwnAccount: async (userId: string) => {
    deletion.calls.push(userId);
    return deletion.run ? deletion.run(userId) : "unavailable";
  },
}));


const { ALICE, BOB, CAROL, DAVE, BEARER_ALICE, BEARER_BOB, BEARER_CAROL, BEARER_DAVE } =
  ACTORS;
const ALICE_PROFILE = "a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1";
const BOB_PROFILE = "b2b2b2b2-b2b2-4b2b-8b2b-b2b2b2b2b2b2";
const CAROL_PROFILE = "c3c3c3c3-c3c3-4c3c-8c3c-c3c3c3c3c3c3";
const DAVE_PROFILE = "d4d4d4d4-d4d4-4d4d-8d4d-d4d4d4d4d4d4";
/**
 * Social product accounts. `provision_social_product_account` mints one on
 * demand, but the Crew RPCs take an ACCOUNT id and the block table takes a
 * PROFILE id, so the two are seeded together and named here rather than read
 * back per cell.
 */
const ALICE_ACCOUNT = "a6a6a6a6-a6a6-4a6a-8a6a-a6a6a6a6a6a6";
const BOB_ACCOUNT = "b6b6b6b6-b6b6-4b6b-8b6b-b6b6b6b6b6b6";
const CAROL_ACCOUNT = "c6c6c6c6-c6c6-4c6c-8c6c-c6c6c6c6c6c6";
const DAVE_ACCOUNT = "d6d6d6d6-d6d6-4d6d-8d6d-d6d6d6d6d6d6";
/**
 * The Crew's own Plan, separate from `PLAN_ID` on purpose: creating a Crew
 * CONSUMES a Plan (it stamps `social_owner_account_id`, rotates every seat
 * token and revokes the open invites), so binding the matrix's private Plan to
 * a Crew would rewrite the state the Plan cells above are asserted against.
 */
const CREW_PLAN_ID = "c7000000-0000-4000-8000-00000000000b";
// The Plan's own host capability. It is never an account token: the client
// sends the two in separate headers.
const CREW_HOST_CAPABILITY = "pm-crew-plan-host-capability-alice";
const CREW_HOST_HEADER = "x-plan-host-capability";
const CREW_HOST_MEMBER_ID = "c7100000-0000-4000-8000-00000000000c";
/** A conversation between Alice and Bob; Carol and Dave are outside it. */
const CONVERSATION_ID = "f0000000-0000-4000-8000-00000000000d";
const ALICE_MESSAGE = "f1000000-0000-4000-8000-00000000000e";
const BOB_MESSAGE = "f2000000-0000-4000-8000-00000000000f";
const MESSAGE_PHOTO_OBJECT = `messages/${CONVERSATION_ID}/${ALICE_MESSAGE}.jpg`;
/** An id of the right SHAPE that names nothing: the wrong-resource cell. */
const UNKNOWN_ID = "00000000-0000-4000-8000-0000000000ff";
/**
 * A device RSVP: a Plan seat with a capability token and NO account behind it,
 * which is how somebody joins a night from a phone without signing up.
 */
const GUEST_MEMBER_ID = "c2000000-0000-4000-8000-000000000010";
const GUEST_TOKEN = "pm-guest-device-token";
const PLAN_ID = "c0000000-0000-4000-8000-000000000003";
const HOST_MEMBER_ID = "c1000000-0000-4000-8000-000000000004";
const HOST_TOKEN = "pm-host-member-token";
const ALICE_PAL = "e5000000-0000-4000-8000-0000000000a1";
const BOB_PAL = "e5000000-0000-4000-8000-0000000000b2";
const ALICE_MEMORY = "d0000000-0000-4000-8000-000000000005";
const ALICE_MOMENT = "d1000000-0000-4000-8000-000000000006";
const ALICE_MOMENT_OBJECT = `night-moments/${ALICE}/${ALICE_MEMORY}/venue.jpg`;
const HIDDEN_DROP = "e0000000-0000-4000-8000-000000000007";
const HIDDEN_PRICE = "e1000000-0000-4000-8000-000000000008";
const ANON_DROP = "e2000000-0000-4000-8000-000000000009";
const VISIBLE_PRICE = "e3000000-0000-4000-8000-00000000000a";
const VISIT_REPORT = "e4000000-0000-4000-8000-00000000000b";
const MODERATOR_TOKEN = "pm-moderator-token-for-this-process-only";
const ROUTE = [
  { venueId: "venue-1f5ygjb" },
  { venueId: "venue-xjf3n0" },
  { venueId: "venue-3h52h" },
];
const REORDERED_ROUTE = [ROUTE[1], ROUTE[0], ROUTE[2]];
/** Pubs the price lanes write against; both are pub kinds in the shipped index. */
const PRICE_VENUE = "venue-xjf3n0";
const SECOND_PRICE_VENUE = "venue-1f5ygjb";
/** A third pub only A reports at, so the drop the moderator cell confirms is unconfirmed by construction. */
const MODERATOR_VENUE = "venue-3h52h";
/** The table-door rows live alone, so no price lane counts the seeded anonymous drop as a second reporter. */
const DOOR_VENUE = "venue-door-0171";

type Handler = (
  request: Request,
  context: { params: Promise<Record<string, string>> },
) => Promise<Response>;

let session: RlsSession | null = null;
let skipReason: string | null = null;
const previousEnv: Record<string, string | undefined> = {};
let handlers: Record<string, Handler> = {};
let hashPlanMemberToken: (token: string) => string = () => "";
const nativeFetch = globalThis.fetch;

const context = <T extends Record<string, string>>(values: T) => ({ params: Promise.resolve(values) });

function request(
  path: string,
  options: {
    bearer?: string;
    key?: string;
    body?: Record<string, unknown>;
    /** A multipart body, for the doors that carry a photo. Sets no content-type:
     *  the runtime writes it with the boundary. */
    form?: FormData;
    method?: string;
    headers?: Record<string, string>;
    readAs?: string; // the signed-in account beside a Plan seat on reads and writes
  } = {},
): Request {
  const headers = new Headers(
    options.form
      ? { ...(options.headers ?? {}) }
      : { "content-type": "application/json", ...(options.headers ?? {}) },
  );
  if (options.bearer) headers.set("authorization", `Bearer ${options.bearer}`);
  if (options.key) headers.set("idempotency-key", options.key);
  if (options.readAs) headers.set("cookie", `${AUTH_READ_COOKIE}=${encodeURIComponent(defined(mintAuthReadCredential(options.readAs) ?? undefined))}`);
  if (options.readAs && options.bearer) {
    headers.set("x-plan-seat", options.bearer);
    headers.set("authorization", `Bearer ${options.readAs === ACTORS.ALICE ? ACTORS.BEARER_ALICE : ACTORS.BEARER_BOB}`);
  }
  return new Request(`http://localhost${path}`, {
    method: options.method ?? (options.body || options.form ? "POST" : "GET"),
    headers,
    ...(options.form ? { body: options.form } : {}),
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  });
}

function requireSession(): RlsSession {
  if (!session) throw new Error("permission matrix session not started");
  return session;
}

function truth(statement: string): string {
  const result = requireSession().sql(statement);
  if (!result.ok) throw new Error(`truth read failed: ${result.err}`);
  return result.out;
}

/**
 * A row count read as a browser role through RLS. A role with no SELECT grant
 * at all is refused by Postgres before any policy runs; that is the strongest
 * denial there is, so it reads as zero rows rather than as a harness fault.
 */
function visibleRows(role: "anon" | "authenticated", sub: string | null, statement: string): number {
  const result = requireSession().sql(statement, { asRole: role, sub });
  if (!result.ok) {
    if (/permission denied/i.test(result.err)) return 0;
    throw new Error(`role read failed: ${result.err}`);
  }
  return Number(result.out);
}

function attemptAsRole(
  role: "anon" | "authenticated",
  sub: string | null,
  statement: string,
): { ok: boolean; err: string } {
  return requireSession().sql(statement, { asRole: role, sub });
}

async function readJson<T>(response: Response): Promise<T> {
  return (await response.json()) as T;
}

beforeAll(async () => {
  const missing = missingPostgresReason();
  if (missing) {
    skipReason = missing;
    console.error(
      [
        "",
        "══════════════════════════════════════════════════════════════",
        "SKIPPING permission matrix (not a pass)",
        `Reason: ${missing}`,
        "npm run test:rls runs this suite where PostgreSQL 16 and PostgREST are installed.",
        "══════════════════════════════════════════════════════════════",
        "",
      ].join("\n"),
    );
    return;
  }
  session = await startRlsSession();

  for (const name of [
    "SUPABASE_URL",
    "SUPABASE_SERVICE_ROLE_KEY",
    "SUPABASE_STORAGE_BUCKET",
    "PLAN_MEMBER_TOKEN_SALT",
    "PLAN_INVITE_TOKEN_SALT",
    "PLAN_IDEMPOTENCY_SECRET",
    "RATE_LIMIT_SALT",
    "ADMIN_TOKEN",
  ]) previousEnv[name] = process.env[name];
  process.env.SUPABASE_URL = session.restBaseUrl;
  process.env.SUPABASE_SERVICE_ROLE_KEY = session.serviceRoleKey;
  process.env.SUPABASE_STORAGE_BUCKET = "pint-drops";
  process.env.PLAN_MEMBER_TOKEN_SALT = "matrix-proof-plan-member-salt";
  process.env.PLAN_INVITE_TOKEN_SALT = "matrix-proof-plan-invite-salt";
  process.env.PLAN_IDEMPOTENCY_SECRET = "matrix-proof-idempotency-secret-32-bytes";
  process.env.RATE_LIMIT_SALT = "matrix-proof-rate-limit-secret-32-bytes";
  // The REAL moderator gate decides every moderator cell. Left unset, the gate
  // opens for everybody under NODE_ENV=test, which would make those cells
  // meaningless rather than green.
  process.env.ADMIN_TOKEN = MODERATOR_TOKEN;

  globalThis.fetch = (input, init) => {
    const rawUrl = input instanceof Request ? input.url : String(input);
    const rewrittenUrl = rawUrl.replace(`${session!.restBaseUrl}/rest/v1`, session!.restBaseUrl);
    const rewrittenInput = input instanceof Request ? new Request(rewrittenUrl, input) : rewrittenUrl;
    return nativeFetch(rewrittenInput, init);
  };

  const [
    planRoute,
    getinRoute,
    recapRoute,
    inviteRoute,
    joinRoute,
    rotateRoute,
    presenceRoute,
    planCard,
    memoriesRoute,
    momentsRoute,
    altTextRoute,
    pintDropsRoute,
    priceSubmitRoute,
    adminPricesRoute,
    accountRoute,
    accountExportRoute,
    crewsRoute,
    crewRoute,
    crewInvitationsRoute,
    crewInvitationRoute,
    crewMembersRoute,
    messagesRoute,
    messageThreadRoute,
    messagePhotoRoute,
    wantedRoute,
    diaryRoute,
    venueSubmissionsRoute,
    venueCorrectionsRoute,
    adminVenueCorrectionsRoute,
    kitchenReportsRoute,
    savedPubsRoute,
    tagsRoute,
    profileRoute,
    planStore,
    crewPalsRoute,
    openCrewRoute,
    usualDrinkRoute,
    crewArrivalRoute,
    leaguesRoute,
    leagueRoute,
    leagueJoinRoute,
    leagueLeaveRoute,
    leagueCodeRoute,
    leagueInviteRoute,
  ] = await Promise.all([
    import("@/app/api/plans/[id]/route"),
    import("@/app/api/plans/[id]/getin/route"),
    import("@/app/api/plans/[id]/recap/route"),
    import("@/app/api/plans/[id]/invites/route"),
    import("@/app/api/plans/[id]/join/route"),
    import("@/app/api/plans/[id]/invite-rotate/route"),
    import("@/app/api/plans/[id]/presence/route"),
    import("@/app/api/plan-card/route"),
    import("@/app/api/night-memories/route"),
    import("@/app/api/night-memories/[id]/moments/route"),
    import("@/app/api/night-moments/[id]/alt-text/route"),
    import("@/app/api/pint-drops/route"),
    import("@/app/api/price-submit/route"),
    import("@/app/api/admin/community-prices/route"),
    import("@/app/api/account/route"),
    import("@/app/api/account/export/route"),
    import("@/app/api/social/crews/route"),
    import("@/app/api/social/crews/[crewId]/route"),
    import("@/app/api/social/crews/[crewId]/invitations/route"),
    import("@/app/api/social/crews/[crewId]/invitations/[invitationId]/route"),
    import("@/app/api/social/crews/[crewId]/members/[memberId]/route"),
    import("@/app/api/messages/route"),
    import("@/app/api/messages/[id]/route"),
    import("@/app/api/messages/[id]/photo/[messageId]/route"),
    import("@/app/api/wanted/route"),
    import("@/app/api/diary/route"),
    import("@/app/api/venue-submissions/route"),
    import("@/app/api/venue-corrections/route"),
    import("@/app/api/admin/venue-corrections/route"),
    import("@/app/api/kitchen-reports/route"),
    import("@/app/api/saved-pubs/route"),
    import("@/app/api/social/tags/route"),
    import("@/app/api/profiles/[handle]/route"),
    import("@/lib/planStore"),
    import("@/app/api/plans/[id]/pals/route"),
    import("@/app/api/plans/[id]/open-crew/route"),
    import("@/app/api/plans/[id]/usual-drink/route"),
    import("@/app/api/social/crews/[crewId]/arrival/route"),
    import("@/app/api/leagues/route"),
    import("@/app/api/leagues/[id]/route"),
    import("@/app/api/leagues/join/route"),
    import("@/app/api/leagues/[id]/leave/route"),
    import("@/app/api/leagues/[id]/code/route"),
    import("@/app/api/leagues/[id]/invite/route"),
  ]);
  handlers = {
    listLeagues: leaguesRoute.GET as Handler,
    createLeague: leaguesRoute.POST as Handler,
    readLeague: leagueRoute.GET as Handler,
    deleteLeague: leagueRoute.DELETE as Handler,
    joinLeague: leagueJoinRoute.POST as Handler,
    leaveLeague: leagueLeaveRoute.POST as Handler,
    leagueCode: leagueCodeRoute.POST as Handler,
    leagueMates: leagueInviteRoute.GET as Handler,
    leagueInvite: leagueInviteRoute.POST as Handler,
    readPlan: planRoute.GET as Handler,
    updatePlan: planRoute.PATCH as Handler,
    getin: getinRoute.GET as Handler,
    recap: recapRoute.GET as Handler,
    createInvite: inviteRoute.POST as Handler,
    join: joinRoute.POST as Handler,
    rotateInvite: rotateRoute.POST as Handler,
    presence: presenceRoute.POST as Handler,
    usualDrink: usualDrinkRoute.POST as Handler,
    crewArrival: crewArrivalRoute.POST as Handler,
    crewPals: crewPalsRoute.GET as Handler,
    openCrew: openCrewRoute.POST as Handler,
    planCard: planCard.GET as unknown as Handler,
    listMemories: memoriesRoute.GET as unknown as Handler,
    createMemory: memoriesRoute.POST as unknown as Handler,
    listMoments: momentsRoute.GET as Handler,
    addMoment: momentsRoute.POST as Handler,
    altText: altTextRoute.PATCH as Handler,
    pintDrops: pintDropsRoute.POST as unknown as Handler,
    pintDropsRead: pintDropsRoute.GET as unknown as Handler,
    priceSubmit: priceSubmitRoute.POST as unknown as Handler,
    adminPrices: adminPricesRoute.POST as unknown as Handler,
    deleteAccount: accountRoute.DELETE as unknown as Handler,
    exportAccount: accountExportRoute.GET as unknown as Handler,
    createCrew: crewsRoute.POST as unknown as Handler,
    listCrews: crewsRoute.GET as unknown as Handler,
    readCrew: crewRoute.GET as Handler,
    updateCrew: crewRoute.PATCH as Handler,
    inviteToCrew: crewInvitationsRoute.POST as Handler,
    decideInvitation: crewInvitationRoute.PATCH as Handler,
    revokeInvitation: crewInvitationRoute.DELETE as Handler,
    removeCrewMember: crewMembersRoute.DELETE as Handler,
    inbox: messagesRoute.GET as unknown as Handler,
    startConversation: messagesRoute.POST as unknown as Handler,
    readThread: messageThreadRoute.GET as Handler,
    writeThread: messageThreadRoute.POST as Handler,
    messagePhoto: messagePhotoRoute.GET as Handler,
    listWanted: wantedRoute.GET as unknown as Handler,
    writeWanted: wantedRoute.POST as unknown as Handler,
    listDiary: diaryRoute.GET as unknown as Handler,
    writeDiary: diaryRoute.POST as unknown as Handler,
    listVenueSubmissions: venueSubmissionsRoute.GET as unknown as Handler,
    writeVenueSubmission: venueSubmissionsRoute.POST as unknown as Handler,
    writeVenueCorrection: venueCorrectionsRoute.POST as unknown as Handler,
    listVenueCorrections: adminVenueCorrectionsRoute.GET as unknown as Handler,
    decideVenueCorrection: adminVenueCorrectionsRoute.PATCH as unknown as Handler,
    readKitchenReport: kitchenReportsRoute.GET as unknown as Handler,
    writeKitchenReport: kitchenReportsRoute.POST as unknown as Handler,
    listSavedPubs: savedPubsRoute.GET as unknown as Handler,
    writeSavedPub: savedPubsRoute.POST as unknown as Handler,
    tagInbox: tagsRoute.GET as unknown as Handler,
    readProfile: profileRoute.GET as Handler,
    writeProfile: profileRoute.PATCH as Handler,
  };
  hashPlanMemberToken = planStore.hashPlanMemberToken;

  deletion.run = (userId) => {
    const result = session!.sql(`delete from auth.users where id = '${userId}'`);
    return result.ok ? "deleted" : "unavailable";
  };

  const seeded = session.sql(`
    insert into auth.users (id) values
      ('${ALICE}'), ('${BOB}'), ('${CAROL}'), ('${DAVE}');

    insert into public.profiles (id, user_id, handle) values
      ('${ALICE_PROFILE}', '${ALICE}', 'alicepm'),
      ('${BOB_PROFILE}', '${BOB}', 'bobpm'),
      ('${CAROL_PROFILE}', '${CAROL}', 'carolpm'),
      ('${DAVE_PROFILE}', '${DAVE}', 'davepm');

    -- Price and contribution checks use the accounts' adult dates of birth.
    insert into public.private_account_identities (user_id, date_of_birth) values
      ('${ALICE}', '1990-01-01'),
      ('${BOB}', '1991-02-02'),
      ('${CAROL}', '1992-03-03'),
      ('${DAVE}', '1993-04-04');

    -- The Social product account each Crew and tag cell acts as.
    insert into public.private_social_accounts (id, clerk_user_id, supabase_user_id, profile_id) values
      ('${ALICE_ACCOUNT}', 'pm-clerk-alice', '${ALICE}', '${ALICE_PROFILE}'),
      ('${BOB_ACCOUNT}', 'pm-clerk-bob', '${BOB}', '${BOB_PROFILE}'),
      ('${CAROL_ACCOUNT}', 'pm-clerk-carol', '${CAROL}', '${CAROL_PROFILE}'),
      ('${DAVE_ACCOUNT}', 'pm-clerk-dave', '${DAVE}', '${DAVE_PROFILE}');

    -- A Crew seat needs a MUTUAL follow with the owner, so Bob and Carol both
    -- have one and Dave has none. Carol's block is then the ONLY thing that
    -- differs between her and Bob, which is what makes the blocked cell a
    -- measurement of the block rather than of a missing follow.
    insert into public.follows (follower_id, followee_id) values
      ('${ALICE_PROFILE}', '${BOB_PROFILE}'), ('${BOB_PROFILE}', '${ALICE_PROFILE}'),
      ('${ALICE_PROFILE}', '${CAROL_PROFILE}'), ('${CAROL_PROFILE}', '${ALICE_PROFILE}');
    insert into public.social_blocks (blocker_profile_id, blocked_profile_id) values
      ('${ALICE_PROFILE}', '${CAROL_PROFILE}');

    -- Alice's private Plan: she owns the row AND holds the host seat.
    insert into public.plans (id, title, start_time, status, route_revision, owner_user_id)
      values ('${PLAN_ID}', 'Alice private night', now() + interval '4 hours', 'ready', 1, '${ALICE}');
    insert into public.plan_stops (plan_id, venue_id, venue_name, position) values
      ('${PLAN_ID}', 'venue-1f5ygjb', 'Venue One', 0),
      ('${PLAN_ID}', 'venue-xjf3n0', 'Venue Two', 1),
      ('${PLAN_ID}', 'venue-3h52h', 'Venue Three', 2);
    insert into public.plan_crew_members (
      id, plan_id, name, token_hash, user_id, status, joined_at, updated_at, can_collaborate
    ) values (
      '${HOST_MEMBER_ID}', '${PLAN_ID}', 'Alice', '${hashPlanMemberToken(HOST_TOKEN)}',
      '${ALICE}', 'in', now(), now(), true
    );

    -- Alice's private Night Memory, one photo Moment, and the object it points at.
    insert into public.night_memories (id, owner_id, title)
      values ('${ALICE_MEMORY}', '${ALICE}', 'Alice night');
    insert into public.night_moments (id, memory_id, owner_id, kind, caption, media_object_key)
      values ('${ALICE_MOMENT}', '${ALICE_MEMORY}', '${ALICE}', 'photo', 'private photo', '${ALICE_MOMENT_OBJECT}');
    insert into storage.objects (bucket_id, name, owner_id, metadata)
      values ('pint-drops', '${ALICE_MOMENT_OBJECT}', '${ALICE}', '{"mimetype":"image/jpeg"}');

    -- A device RSVP on the matrix Plan: a seat, a token, and no account.
    insert into public.plan_crew_members (
      id, plan_id, name, token_hash, user_id, status, joined_at, updated_at, can_collaborate
    ) values (
      '${GUEST_MEMBER_ID}', '${PLAN_ID}', 'Guest phone', '${hashPlanMemberToken(GUEST_TOKEN)}',
      null, 'in', now(), now(), false
    );

    -- The Crew's own Plan. Its host seat token IS Alice's bearer, because the
    -- Crew create route reads ONE Authorization header for both the identity
    -- and the host capability; a browser sends the seat token there and names
    -- itself through the resume cookie.
    insert into public.plans (id, title, start_time, status, route_revision, owner_user_id)
      values ('${CREW_PLAN_ID}', 'Alice crew night', now() + interval '4 hours', 'ready', 1, '${ALICE}');
    insert into public.plan_stops (plan_id, venue_id, venue_name, position) values
      ('${CREW_PLAN_ID}', 'venue-1f5ygjb', 'Venue One', 0);
    insert into public.plan_crew_members (
      id, plan_id, name, token_hash, user_id, status, joined_at, updated_at, can_collaborate
    ) values (
      '${CREW_HOST_MEMBER_ID}', '${CREW_PLAN_ID}', 'Alice', '${hashPlanMemberToken(CREW_HOST_CAPABILITY)}',
      '${ALICE}', 'in', now(), now(), true
    );

    -- A private conversation between Alice and Bob, one message each way, and
    -- the object one of them points at. The conversations and messages tables
    -- are the RLS-enabled-no-policy pair: the route is the whole gate, so the
    -- route is where every cell below is asserted.
    insert into public.conversations (id, handle_a, handle_b, user_id_a, user_id_b)
      values ('${CONVERSATION_ID}', 'alicepm', 'bobpm', '${ALICE}', '${BOB}');
    insert into public.messages (
      id, conversation_id, sender_handle, sender_user_id, body, created_at,
      attachment_kind, attachment_object_key, attachment_width, attachment_height
    ) values
        ('${ALICE_MESSAGE}', '${CONVERSATION_ID}', 'alicepm', '${ALICE}', 'Alice private line',
          now() - interval '2 minutes', 'photo', '${MESSAGE_PHOTO_OBJECT}', 800, 1000),
        ('${BOB_MESSAGE}', '${CONVERSATION_ID}', 'bobpm', '${BOB}', 'Bob private line',
          now() - interval '1 minute', null, null, null, null);
    insert into storage.objects (bucket_id, name, owner_id, metadata)
      values ('pint-drops', '${MESSAGE_PHOTO_OBJECT}', '${ALICE}', '{"mimetype":"image/jpeg"}');

    -- A hidden Pint Drop and a hidden community price: moderation state a
    -- browser role may never read back.
    insert into public.pint_drops (id, venue_id, handle, price_gbp, status, visibility)
      values ('${HIDDEN_DROP}', '${PRICE_VENUE}', 'alicepm', 3.10, 'hidden', 'public');
    insert into public.community_prices (id, venue_id, drink_category, price_pennies, actor, contributor_handle, hidden_at)
      values ('${HIDDEN_PRICE}', '${PRICE_VENUE}', 'beer', 310, 'profile:${ALICE_PROFILE}', 'alicepm', now());
    insert into public.pint_drops (
      id, venue_id, handle, price_gbp, status, visibility, moderator_note, report_reason, receipt_photo_key
    ) values (
      '${ANON_DROP}', '${DOOR_VENUE}', 'secret_author', 4.20, 'visible', 'anonymous',
      'staff-only-note', 'reported-in-private', 'receipts/secret_author/bill.jpg'
    );
    insert into public.community_prices (
      id, venue_id, drink_category, price_pennies, actor, contributor_handle
    ) values (
      '${VISIBLE_PRICE}', '${DOOR_VENUE}', 'wine', 450, 'profile:${BOB_PROFILE}', 'secret_author'
    );
    insert into public.structured_visit_reports (
      id, venue_id, handle, visited_at, note, status, moderator_note
    ) values (
      '${VISIT_REPORT}', '${DOOR_VENUE}', 'secret_author', '2026-09-01', 'how the night felt', 'visible', 'staff-only-note'
    );
  `);
  if (!seeded.ok) throw new Error(`Couldn't seed the permission matrix: ${seeded.err}`);
}, 180_000);

afterAll(async () => {
  globalThis.fetch = nativeFetch;
  for (const [name, value] of Object.entries(previousEnv)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  await session?.stop();
}, 30_000);

beforeEach((ctx) => {
  if (skipReason) ctx.skip(true, skipReason);
});

type PreviewBody = {
  visibility?: string;
  stops?: unknown;
  crew?: unknown;
  plan?: { title?: string };
  stopCount?: number;
  hostDisplayName?: string;
};

function expectPreview(body: PreviewBody): void {
  expect(body.visibility).toBe("preview");
  expect(body.stops).toBeUndefined();
  expect(body.crew).toBeUndefined();
  expect(body.plan).toBeUndefined();
  expect(JSON.stringify(body)).not.toContain("Alice private night");
  expect(JSON.stringify(body)).not.toContain("Venue One");
}

function planRevision(): number {
  return Number(truth(`select route_revision from public.plans where id = '${PLAN_ID}'`));
}

function planStopOrder(): string {
  return truth(
    `select string_agg(venue_id, ',' order by position) from public.plan_stops where plan_id = '${PLAN_ID}'`,
  );
}

listingRsvpPermissionCases({ actors: ACTORS, truth, visibleRows, request });
addLinkInvitePermissionCases({ actors: ACTORS, truth, attemptAsRole, request });
venueAreaPermissionCases({ actors: ACTORS, truth, attemptAsRole, request, reloadSchema: () => requireSession().reloadPostgrestSchema() });
accountOutingPermissionCases({ actors: ACTORS, truth, attemptAsRole, request });
pubCostsPermissionCases({ actors: ACTORS, truth, request });

describe("private Plan: read", () => {
  it("anonymous, user B, and a bare Supabase bearer all get the preview and never the route", async () => {
    for (const bearer of [undefined, BEARER_BOB, BEARER_ALICE]) {
      const response = await defined(handlers.readPlan)(
        request(`/api/plans/${PLAN_ID}`, { bearer }),
        context({ id: PLAN_ID }),
      );
      expect(response.status).toBe(200);
      const body = await readJson<PreviewBody>(response);
      expectPreview(body);
      expect(body.stopCount).toBe(3);
    }
  });

  it("the host's member capability is what opens the member state", async () => {
    const response = await defined(handlers.readPlan)(
      request(`/api/plans/${PLAN_ID}`, { bearer: HOST_TOKEN, readAs: ALICE }),
      context({ id: PLAN_ID }),
    );
    expect(response.status).toBe(200);
    const body = await readJson<{ plan: { title: string }; stops: unknown[]; crew: unknown[] }>(response);
    expect(body.plan.title).toBe("Alice private night");
    expect(body.stops).toHaveLength(3);
    // Alice's own seat plus the device RSVP the guest cells act as.
    expect(body.crew).toHaveLength(2);
  });

  it("the get-in and recap views answer the preview to a stranger", async () => {
    for (const handler of [handlers.getin, handlers.recap]) {
      for (const bearer of [undefined, BEARER_BOB]) {
        const response = await defined(handler)(
          request(`/api/plans/${PLAN_ID}/x`, { bearer }),
          context({ id: PLAN_ID }),
        );
        expect(response.status).toBe(200);
        const body = await readJson<PreviewBody>(response);
        expect(body.visibility).toBe("preview");
        expect(JSON.stringify(body)).not.toContain("Venue One");
      }
    }
  });

  it("the unfurler card renders for anyone and reads only the preview", async () => {
    const response = await defined(handlers.planCard)(
      request(`/api/plan-card?id=${PLAN_ID}`),
      context({}),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("image/png");
    // The card is built from buildPlanPrivacyPreview alone (see its source);
    // the preview DTO carries no stop name and no title, asserted above.
  });

  it("at the table: the owner reads her Plan, a stranger and anonymous read nothing, and the seat token is not a column anyone may select", async () => {
    const owner = await requireSession().rest(`/plans?select=id&id=eq.${PLAN_ID}`, { sub: ALICE });
    expect(owner.status).toBe(200);
    expect(owner.body).toEqual([{ id: PLAN_ID }]);

    const stranger = await requireSession().rest(`/plans?select=id&id=eq.${PLAN_ID}`, { sub: BOB });
    expect(stranger.status).toBe(200);
    expect(stranger.body).toEqual([]);

    const anonymous = await requireSession().rest(`/plans?select=id&id=eq.${PLAN_ID}`);
    expect(anonymous.status === 200 ? anonymous.body : []).toEqual([]);

    for (const table of ["plan_stops", "plan_crew_members"]) {
      const strangerRows = await requireSession().rest(`/${table}?select=plan_id&plan_id=eq.${PLAN_ID}`, { sub: BOB });
      expect(strangerRows.status).toBe(200);
      expect(strangerRows.body).toEqual([]);
    }

    const tokenColumn = await requireSession().rest(
      `/plan_crew_members?select=token_hash&plan_id=eq.${PLAN_ID}`,
      { sub: ALICE },
    );
    expect(tokenColumn.status).toBeGreaterThanOrEqual(400);
  });
});

describe("private Plan: write", () => {
  it("anonymous and user B cannot replace the route, rotate the invite, or set presence, and nothing moves", async () => {
    const revisionBefore = planRevision();
    const orderBefore = planStopOrder();
    for (const bearer of [undefined, BEARER_BOB]) {
      const replaced = await defined(handlers.updatePlan)(
        request(`/api/plans/${PLAN_ID}`, {
          method: "PATCH",
          bearer,
          body: { stops: REORDERED_ROUTE, expectedRouteRevision: revisionBefore },
        }),
        context({ id: PLAN_ID }),
      );
      expect([400, 403]).toContain(replaced.status);

      const rotated = await defined(handlers.rotateInvite)(
        request(`/api/plans/${PLAN_ID}/invite-rotate`, { bearer, body: {} }),
        context({ id: PLAN_ID }),
      );
      expect(rotated.status).toBe(403);

      const presence = await defined(handlers.presence)(
        request(`/api/plans/${PLAN_ID}/presence`, { bearer, body: { status: "here" } }),
        context({ id: PLAN_ID }),
      );
      // No member authority at all is 401 PLAN_PRESENCE_REQUIRED; a foreign one is 403.
      expect(bearer === undefined ? [401] : [400, 403]).toContain(presence.status);
    }
    expect(planRevision()).toBe(revisionBefore);
    expect(planStopOrder()).toBe(orderBefore);
    expect(truth(`select status from public.plan_crew_members where id = '${HOST_MEMBER_ID}'`)).toBe("in");
  });

  it("usual drink (0211): anonymous and user B set nothing, the host sets her own, and no browser role reads the column", async () => {
    for (const bearer of [undefined, BEARER_BOB]) {
      const refused = await defined(handlers.usualDrink)(
        request(`/api/plans/${PLAN_ID}/usual-drink`, { bearer, body: { usualDrink: "wine" } }),
        context({ id: PLAN_ID }),
      );
      expect([400, 403]).toContain(refused.status);
    }
    expect(truth(`select usual_drink is null from public.plan_crew_members where id = '${HOST_MEMBER_ID}'`)).toBe("true");

    const saved = await defined(handlers.usualDrink)(
      request(`/api/plans/${PLAN_ID}/usual-drink`, { bearer: HOST_TOKEN, readAs: ALICE, body: { usualDrink: "wine" } }),
      context({ id: PLAN_ID }),
    );
    expect(saved.status, await saved.text()).toBe(200);
    expect(truth(`select usual_drink from public.plan_crew_members where id = '${HOST_MEMBER_ID}'`)).toBe("wine");

    // The column is not in 0172's authenticated column grant, so even the
    // seat's owner cannot select it through PostgREST.
    const column = await requireSession().rest(
      `/plan_crew_members?select=usual_drink&plan_id=eq.${PLAN_ID}`,
      { sub: ALICE },
    );
    expect(column.status).toBeGreaterThanOrEqual(400);
    for (const [role, sub] of [["anon", null], ["authenticated", ALICE], ["authenticated", BOB]] as const) {
      const written = attemptAsRole(
        role,
        sub,
        `update public.plan_crew_members set usual_drink = 'soft' where id = '${HOST_MEMBER_ID}'`,
      );
      expect(written.ok ? truth(`select usual_drink from public.plan_crew_members where id = '${HOST_MEMBER_ID}'`) : "refused")
        .not.toBe("soft");
    }
  });

  it("the host's capability replaces the route (the control cell)", async () => {
    const revisionBefore = planRevision();
    const replaced = await defined(handlers.updatePlan)(
      request(`/api/plans/${PLAN_ID}`, {
        method: "PATCH",
        bearer: HOST_TOKEN, readAs: ALICE,
        body: { stops: REORDERED_ROUTE, expectedRouteRevision: revisionBefore },
      }),
      context({ id: PLAN_ID }),
    );
    expect(replaced.status, await replaced.text()).toBe(200);
    expect(planRevision()).toBe(revisionBefore + 1);
    expect(planStopOrder()).toBe(REORDERED_ROUTE.map((stop) => defined(stop).venueId).join(","));
  });

  it("at the table: no browser role may write a Plan row, its stops, or its crew", async () => {
    for (const [role, sub] of [["anon", null], ["authenticated", ALICE], ["authenticated", BOB]] as const) {
      const renamed = attemptAsRole(role, sub, `update public.plans set title = 'stolen' where id = '${PLAN_ID}'`);
      expect(renamed.ok ? truth(`select title from public.plans where id = '${PLAN_ID}'`) : "refused")
        .not.toBe("stolen");
      const stopped = attemptAsRole(
        role,
        sub,
        `insert into public.plan_stops (plan_id, venue_id, venue_name, position) values ('${PLAN_ID}', 'venue-x', 'X', 9)`,
      );
      expect(stopped.ok).toBe(false);
      const seated = attemptAsRole(
        role,
        sub,
        `insert into public.plan_crew_members (plan_id, name, token_hash, user_id) values ('${PLAN_ID}', 'Intruder', repeat('f', 64), '${BOB}')`,
      );
      expect(seated.ok).toBe(false);
    }
    // Alice's seat and the device RSVP, and nothing a browser role added.
    expect(truth(`select count(*) from public.plan_crew_members where plan_id = '${PLAN_ID}'`)).toBe("2");
    expect(
      truth(`select count(*) from public.plan_crew_members where plan_id = '${PLAN_ID}' and name = 'Intruder'`),
    ).toBe("0");
  });
});

it("only the host can cancel an unchanged repeat before guests reply", async () => {
  const { PATCH } = await import("@/app/api/plans/[id]/route");
  const id = "33333333-3333-4333-8333-333800000008";
  const seat = "matrix-repeat-cancel-seat";
  const token = "b".repeat(32);
  const startTime = new Date(Date.now() + 3 * 86400000).toISOString();
  const draft = { title: "The Lamb", startTime, venueIds: ["venue-a", "venue-b"], inviteToken: token };
  const cancel = (edits = {}, readAs = ALICE) => PATCH(request(`/api/plans/${id}`, {
    bearer: seat, readAs, body: { cancelRepeat: { ...draft, ...edits } },
  }), context({ id }));
  truth(`
    insert into public.plans (id,title,start_time,status,owner_user_id,invite_token)
      values ('${id}','The Lamb','${startTime}','ready','${ALICE}','${token}');
    insert into public.plan_stops(plan_id,venue_id,venue_name,position) values
      ('${id}','venue-a','The Lamb',0), ('${id}','venue-b','The Bell',1);
    insert into public.plan_crew_members(plan_id,name,token_hash,user_id)
      values ('${id}','Alice','${hashPlanMemberToken(seat)}','${ALICE}');
  `);
  try {
    expect((await cancel({}, BOB)).ok).toBe(false);
    for (const changed of [{ venueIds: ["venue-b", "venue-a"] }, { title: "Renamed" },
      { startTime: new Date(Date.now() + 86400000).toISOString() }, { inviteToken: "c".repeat(32) }]) {
      expect((await cancel(changed)).status).toBe(409);
    }
    truth(`insert into public.plan_invite_rsvps(plan_id,submitter_hash,display_name,status)
      values ('${id}',repeat('a',64),'Sam','maybe')`);
    expect((await cancel()).status).toBe(409);
    expect(truth(`select status from public.plans where id='${id}'`)).toBe("ready");
    truth(`delete from public.plan_invite_rsvps where plan_id='${id}'`);
    expect((await cancel()).status).toBe(200);
    expect(truth(`select status from public.plans where id='${id}'`)).toBe("abandoned");
    const { POST } = await import("@/app/api/invite/[token]/rsvp/route");
    for (const status of ["going", "maybe"]) {
      const response = await POST(request(`/api/invite/${token}/rsvp`, {
        bearer: BEARER_BOB, body: { status },
      }), context({ token }));
      expect(response.status, await response.clone().text()).toBe(404);
    }
    expect(truth(`select count(*) from public.plan_crew_members where plan_id='${id}'`)).toBe("1");
    expect(truth(`select count(*) from public.plan_invite_rsvps where plan_id='${id}'`)).toBe("0");
  } finally {
    truth(`delete from public.plans where id='${id}'`);
  }
});

it("Plan time votes belong to one signed-in invite holder and never grant attendance", async () => {
  const { GET, POST } = await import("@/app/api/plans/[id]/shortlist/route");
  const id = "33333333-3333-4333-8333-333800000007";
  const seat = "matrix-time-vote-seat";
  const token = "e".repeat(32);
  const path = `/api/plans/${id}/shortlist?times=1`;
  const ctx = context({ id });
  truth(`
    insert into public.plans (id,title,start_time,status,owner_user_id,invite_token)
      values ('${id}','The Lamb',now()+interval '3 days','ready','${ALICE}','${token}');
    insert into public.plan_stops(plan_id,venue_id,venue_name,position) values ('${id}','venue-1yd70c7','The Lamb',0);
    insert into public.plan_crew_members(plan_id,name,token_hash,user_id)
      values ('${id}','Alice','${hashPlanMemberToken(seat)}','${ALICE}');
  `);
  try {
    const headers = { "x-plan-invite": token };
    const host = (body: Record<string, unknown>) => POST(request(path, { bearer: seat, readAs: ALICE, body }), ctx);
    const date = new Date(Date.now() + 2 * 86400000).toISOString().slice(0,10);
    const starts = [date + "T19:00", date + "T20:00"];
    truth(`insert into public.plan_invite_rsvps(plan_id,submitter_hash,display_name,status) values ('${id}',repeat('a',64),'Sam','maybe')`);
    const tooLate = await host({ starts });
    expect(tooLate.status).toBe(409);
    expect(await tooLate.json()).toMatchObject({ code: "PLAN_HAS_REPLIES" });
    expect(await (await GET(request(path, { bearer: seat, readAs: ALICE }), ctx)).json()).toMatchObject({ poll: null, replied: true });
    expect(await (await GET(request(path, { headers }), ctx)).json()).not.toHaveProperty("replied");
    truth(`delete from public.plan_invite_rsvps where plan_id='${id}'`);
    const opened = await host({ starts });
    expect(opened.status, await opened.clone().text()).toBe(200);
    const choice = (await opened.json()).poll.options[1].label;
    const body = { vote: 1, choice };
    expect((await POST(request(path, { headers, body }), ctx)).status).toBe(401);
    const vote = await POST(request(path, { bearer: BEARER_BOB, headers, body }), ctx);
    expect(await vote.json()).toMatchObject({ poll: { viewerOptionIndex: 1, totalVotes: 1 } });
    for (const bearer of [undefined, BEARER_ALICE, BEARER_BOB]) {
      const view = await GET(request(path, { headers, bearer }), ctx);
      const reply = await view.json();
      expect(reply.poll.viewerOptionIndex).toBe(bearer === BEARER_BOB ? 1 : null);
      expect(JSON.stringify(reply)).not.toContain(BOB);
    }
    for (const user of [null, ALICE, BOB]) {
      const role = user ? "authenticated" : "anon";
      for (const statement of [
        "select count(*) from pubmax_private.plan_time_ballots", "select count(*) from pubmax_private.plan_time_polls",
        "select public.plan_time_vote_atomic(null,null,null,null,null,'read',null,null,null)",
        "select public.cancel_repeat_plan(null,null,null,null,null,null,null)",
      ]) {
        expect(attemptAsRole(role, user, statement).err).toMatch(/permission denied/i);
      }
    }
    expect((await host({ confirm: 1, choice })).status).toBe(200);
    expect(truth(`select count(*) from public.plan_crew_members where plan_id='${id}'`)).toBe("1");
    expect(truth(`select count(*) from pubmax_private.plan_time_ballots where plan_id='${id}'`)).toBe("0");
  } finally {
    truth(`delete from public.plans where id='${id}'`);
  }
});

describe("invite capability", () => {
  let inviteToken = "";
  let guestToken = "";

  it("an invite token is not a member token: as a bearer it reads the preview and edits nothing", async () => {
    const created = await defined(handlers.createInvite)(
      request(`/api/plans/${PLAN_ID}/invites`, {
        bearer: HOST_TOKEN, readAs: ALICE,
        key: "matrix-invite-1",
        body: { expiresInMinutes: 30 },
      }),
      context({ id: PLAN_ID }),
    );
    console.error("CREATE CREW:", created.status, await created.clone().text());
    expect(created.status, await created.clone().text()).toBe(201);
    inviteToken = (await readJson<{ token: string }>(created)).token;
    expect(inviteToken).toBeTruthy();

    const read = await defined(handlers.readPlan)(
      request(`/api/plans/${PLAN_ID}`, { bearer: inviteToken }),
      context({ id: PLAN_ID }),
    );
    expect(read.status).toBe(200);
    expectPreview(await readJson<PreviewBody>(read));

    const revision = planRevision();
    const edited = await defined(handlers.updatePlan)(
      request(`/api/plans/${PLAN_ID}`, {
        method: "PATCH",
        bearer: inviteToken,
        body: { stops: ROUTE, expectedRouteRevision: revision },
      }),
      context({ id: PLAN_ID }),
    );
    expect([400, 403]).toContain(edited.status);
    expect(planRevision()).toBe(revision);
  });

  it("user B redeems the invite into one seat bound to her account, and the seat is what opens the member view", async () => {
    const joined = await defined(handlers.join)(
      request(`/api/plans/${PLAN_ID}/join`, {
        bearer: BEARER_BOB,
        key: "matrix-join-bob",
        body: { name: "Bob", inviteToken },
      }),
      context({ id: PLAN_ID }),
    );
    expect(joined.status, await joined.clone().text()).toBe(200);
    guestToken = (await readJson<{ memberToken: string }>(joined)).memberToken;
    expect(guestToken).toBeTruthy();
    expect(truth(
      `select count(*) from public.plan_crew_members where plan_id = '${PLAN_ID}' and user_id = '${BOB}' and membership_revoked_at is null`,
    )).toBe("1");

    const member = await defined(handlers.readPlan)(
      request(`/api/plans/${PLAN_ID}`, { bearer: guestToken, readAs: BOB }),
      context({ id: PLAN_ID }),
    );
    expect(member.status).toBe(200);
    expect((await readJson<{ stops: unknown[] }>(member)).stops).toHaveLength(3);

    // The account bearer alone is still the preview: capability, not identity,
    // is the Plan's read key (audit section 5 observed the same).
    const bare = await defined(handlers.readPlan)(
      request(`/api/plans/${PLAN_ID}`, { bearer: BEARER_BOB }),
      context({ id: PLAN_ID }),
    );
    expectPreview(await readJson<PreviewBody>(bare));

    // At the table, the seat makes B a participant: RLS now answers her JWT.
    const rows = await requireSession().rest(`/plans?select=id&id=eq.${PLAN_ID}`, { sub: BOB });
    expect(rows.body).toEqual([{ id: PLAN_ID }]);
  });

  it("crew Pals: a member sees only the OTHER members' Pals their owners showed to the crew, and nobody else sees any", async () => {
    // Both seated accounts have a Pal, saved as the app saves one: with no age attestation.
    // Alice shows hers to the crew; Bob keeps his private.
    truth(`
      insert into public.pub_pals (id, owner_id, name, appearance, personality, voice, muted, hidden, crew_visible)
      values
        ('${ALICE_PAL}', '${ALICE}', 'Ripley',
         '{"species":"robin","signalAffinity":"beer","material":"hologram","accessory":"none"}',
         '{"playfulness":60,"energy":50,"storytelling":50,"relationship":"sidekick"}',
         '{"id":"ember","pace":50,"warmth":50,"energy":50}', false, false, true),
        ('${BOB_PAL}', '${BOB}', 'Moss',
         '{"species":"fox","signalAffinity":"gin","material":"chrome","accessory":"none"}',
         '{"playfulness":60,"energy":50,"storytelling":50,"relationship":"sidekick"}',
         '{"id":"ember","pace":50,"warmth":50,"energy":50}', false, false, false);
      select 1`);

    const readPals = (bearer?: string) => defined(handlers.crewPals)(
      request(`/api/plans/${PLAN_ID}/pals`, bearer ? { bearer, readAs: bearer === guestToken ? BOB : bearer === HOST_TOKEN ? ALICE : undefined } : {}),
      context({ id: PLAN_ID }),
    );

    // Bob's seat sees Alice's Pal, by its name and look alone.
    const asBob = await readPals(guestToken);
    expect(asBob.status).toBe(200);
    const bobText = await asBob.text();
    expect(JSON.parse(bobText)).toEqual({
      visibility: "member",
      pals: [{ id: ALICE_PAL, name: "Ripley", species: "robin", personality: { playfulness: 60, energy: 50, storytelling: 50, relationship: "sidekick" }, muted: false }],
    });
    expect(bobText).not.toContain(ALICE);
    expect(bobText).not.toContain(HOST_MEMBER_ID);

    // Alice's seat sees no Pal: Bob kept his private, and her own never comes back.
    expect(await readJson(await readPals(HOST_TOKEN))).toEqual({ visibility: "member", pals: [] });

    // No capability, no crew: anonymous, an account bearer and the invite token all read the preview.
    for (const bearer of [undefined, BEARER_BOB, BEARER_ALICE, inviteToken]) {
      expect(await readJson(await readPals(bearer))).toEqual({ visibility: "preview" });
    }

    // At the table, a Pal answers its owner alone, crew choice or not.
    expect(visibleRows("authenticated", BOB, `select count(*) from public.pub_pals where owner_id = '${ALICE}'`)).toBe(0);
    expect(visibleRows("authenticated", ALICE, `select count(*) from public.pub_pals where owner_id = '${ALICE}'`)).toBe(1);
    expect(visibleRows("anon", null, "select count(*) from public.pub_pals")).toBe(0);

    // Bob turns his on: now Alice's seat sees Moss.
    truth(`update public.pub_pals set crew_visible = true where owner_id = '${BOB}'; select 1`);
    const asAlice = await readJson<{ pals: Array<{ name: string }> }>(await readPals(HOST_TOKEN));
    expect(asAlice.pals.map((pal) => pal.name)).toEqual(["Moss"]);

    // A hidden Pal stays off the crew's map even when shown.
    truth(`update public.pub_pals set hidden = true where owner_id = '${BOB}'; select 1`);
    expect(await readJson(await readPals(HOST_TOKEN))).toEqual({ visibility: "member", pals: [] });
  });

  it("refuses a spent invite and reuses the account's seat for a fresh invite", async () => {
    const replay = await defined(handlers.join)(
      request(`/api/plans/${PLAN_ID}/join`, {
        key: "matrix-join-replay",
        body: { name: "Again", inviteToken },
      }),
      context({ id: PLAN_ID }),
    );
    expect(replay.status).toBeGreaterThanOrEqual(400);

    const fresh = await defined(handlers.createInvite)(
      request(`/api/plans/${PLAN_ID}/invites`, {
        bearer: HOST_TOKEN, readAs: ALICE,
        key: "matrix-invite-2",
        body: { expiresInMinutes: 30 },
      }),
      context({ id: PLAN_ID }),
    );
    const second = (await readJson<{ token: string }>(fresh)).token;
    const secondSeat = await defined(handlers.join)(
      request(`/api/plans/${PLAN_ID}/join`, {
        bearer: BEARER_BOB,
        key: "matrix-join-bob-second-seat",
        body: { name: "Bob again", inviteToken: second },
      }),
      context({ id: PLAN_ID }),
    );
    expect(secondSeat.status).toBe(200);
    expect(truth(
      `select count(*) from public.plan_crew_members where plan_id = '${PLAN_ID}' and user_id = '${BOB}'`,
    )).toBe("1");
  });

  it("a guest capability may not rotate the invite link", async () => {
    const rotated = await defined(handlers.rotateInvite)(
      request(`/api/plans/${PLAN_ID}/invite-rotate`, { bearer: guestToken, readAs: BOB, body: {} }),
      context({ id: PLAN_ID }),
    );
    expect(rotated.status).toBe(403);
  });

  it("a removed member loses both doors at once", async () => {
    // The statement remove_plan_invite_rsvp_membership_atomic (0124) runs when
    // the host removes a seat: the membership is revoked and the seat's token
    // hash rotated, in one write.
    const revoked = requireSession().sql(`
      update public.plan_crew_members
         set membership_revoked_at = now(),
             token_hash = encode(extensions.gen_random_bytes(32), 'hex'),
             updated_at = now()
       where plan_id = '${PLAN_ID}' and user_id = '${BOB}' and membership_revoked_at is null
    `);
    expect(revoked.ok, revoked.err).toBe(true);

    const read = await defined(handlers.readPlan)(
      request(`/api/plans/${PLAN_ID}`, { bearer: guestToken }),
      context({ id: PLAN_ID }),
    );
    expectPreview(await readJson<PreviewBody>(read));

    const presence = await defined(handlers.presence)(
      request(`/api/plans/${PLAN_ID}/presence`, { bearer: guestToken, body: { status: "here" } }),
      context({ id: PLAN_ID }),
    );
    expect([400, 403]).toContain(presence.status);

    // The table door (0144): before it, every Plan policy read a helper that
    // never learned about revocation, and a removed account kept SELECT on the
    // Plan, its stops and its crew through PostgREST.
    const rows = await requireSession().rest(`/plans?select=id&id=eq.${PLAN_ID}`, { sub: BOB });
    expect(rows.body).toEqual([]);
    for (const table of ["plan_stops", "plan_crew_members"]) {
      const strangerRows = await requireSession().rest(`/${table}?select=plan_id&plan_id=eq.${PLAN_ID}`, { sub: BOB });
      expect(strangerRows.body).toEqual([]);
    }
  });

  it("the participant helper the policies read is the one that knows about revocation, and it is not an exposed RPC", async () => {
    expect(truth(`
      select string_agg(n.nspname, ',' order by n.nspname)
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where p.proname = 'rls_is_plan_participant'
    `)).toBe("pubmax_private");
    expect(truth(`
      select position('membership_revoked_at' in pg_get_functiondef('pubmax_private.rls_is_plan_participant(uuid)'::regprocedure)) > 0
    `)).toBe("true");
    expect(truth(`
      select string_agg(distinct qual, ',')
        from pg_policies
       where tablename in ('plans', 'plan_stops', 'plan_crew_members') and cmd = 'SELECT'
    `)).not.toContain("public.rls_is_plan_participant");
    const rpc = await requireSession().rest(`/rpc/rls_is_plan_participant?p_plan_id=${PLAN_ID}`, { sub: BOB });
    expect(rpc.status).toBeGreaterThanOrEqual(400);
  });
});

describe("private Night Memory, Moment and its object", () => {
  let bobMemory = "";

  it("keeps Story source text host-only across every publication state and dependent policy", async () => {
    const memoryStore = await import("@/lib/nightMemoryStore");
    for (const visibility of ["private", "unlisted", "public"] as const) {
      const story = await memoryStore.createNightStory(ALICE, {
        memoryId: ALICE_MEMORY, title: "Retained Story source", summary: "Host source text",
      });
      if (!story) throw new Error("Story fixture failed");
      if (visibility !== "private") {
        truth(`update public.night_stories set status='published', visibility='${visibility}', published_at=now()
          where id='${story.id}' returning id`);
      }
      truth(`insert into public.night_story_contributors(story_id,profile_id,role,status,joined_at)
        values ('${story.id}','${BOB}','editor','accepted',now());
        insert into public.night_story_moments(story_id,moment_id,position)
        values ('${story.id}','${ALICE_MOMENT}',0);
        insert into public.night_story_publish_proposals(id,story_id,requested_by,moment_ids,visibility,token_hash,expires_at)
        values (gen_random_uuid(),'${story.id}','${BOB}',array['${ALICE_MOMENT}'::uuid],'public',repeat('a',64),now()+interval '1 hour')`);

      const path = `/night_stories?id=eq.${story.id}&select=title,summary`;
      const host = await requireSession().rest(path, { sub: ALICE });
      expect(host.status).toBe(200);
      expect(host.body).toEqual([{ title: "Retained Story source", summary: "Host source text" }]);
      for (const sub of [BOB, CAROL, DAVE]) {
        const refused = await requireSession().rest(path, { sub });
        expect(refused.status).toBe(200);
        expect(refused.body).toEqual([]);
      }
      const anonymous = await requireSession().rest(path);
      expect(anonymous.status).toBe(401);
      expect(anonymous.text).not.toContain("Retained Story source");
      expect(anonymous.text).not.toContain("Host source text");

      for (const table of ["night_story_contributors", "night_story_publish_proposals", "night_story_moments"]) {
        const count = `select count(*) from public.${table} where story_id='${story.id}'`;
        const total = Number(truth(count));
        expect(total).toBeGreaterThan(0);
        expect(visibleRows("authenticated", ALICE, count)).toBe(total);
        expect(visibleRows("authenticated", BOB, count)).toBe(table === "night_story_moments" ? 0 : 1);
        expect(visibleRows("authenticated", CAROL, count)).toBe(0);
        expect(visibleRows("anon", null, count)).toBe(0);
      }
      const before = truth(`select row_to_json(s)::text from public.night_stories s where id='${story.id}'`);
      for (const [role, sub] of [["anon", null], ["authenticated", ALICE], ["authenticated", BOB]] as const) {
        for (const statement of [
          `update public.night_stories set title='overwritten' where id='${story.id}'`,
          `delete from public.night_stories where id='${story.id}'`,
          `insert into public.night_stories(id,memory_id,host_editor_id,title)
            values(gen_random_uuid(),'${ALICE_MEMORY}','${ALICE}','forged')`,
        ]) {
          expect(attemptAsRole(role, sub, statement).ok).toBe(false);
        }
      }
      expect(truth(`select row_to_json(s)::text from public.night_stories s where id='${story.id}'`)).toBe(before);
      const service = requireSession().sql(`select title from public.night_stories where id='${story.id}'`, { asRole: "service_role" });
      expect(service.ok).toBe(true);
      expect(service.out).toBe("Retained Story source");
      for (const actor of [null, CAROL]) {
        const publicRead = await memoryStore.readNightStory(story.id, actor);
        if (visibility === "private") {
          expect(publicRead).toEqual({ status: "absent" });
        } else {
          expect(publicRead).toMatchObject({ status: "found", story: { title: "Retained Story source" } });
        }
      }
    }
  });

  it("executes draft authorisation atomically and refuses browser-role RPC calls", async () => {
    const memoryStore = await import("@/lib/nightMemoryStore");
    const story = await memoryStore.createNightStory(ALICE, { memoryId: ALICE_MEMORY, title: "Original draft" });
    if (!story) throw new Error("Story fixture failed");
    const edit = (actor: string, title: string) => `select public.update_night_story_draft_atomic(
      '${story.id}','${actor}','${title}','Draft summary',now())`;
    const serviceEdit = (actor: string, title: string) => {
      const result = requireSession().sql(edit(actor, title), { asRole: "service_role" });
      if (!result.ok) throw new Error(result.err);
      return result.out;
    };
    expect(serviceEdit(ALICE, "Host edit")).toBe("true");
    expect(await memoryStore.upsertStoryContributor(ALICE, story.id, { handle: "bobpm", role: "editor" })).not.toBeNull();
    expect(serviceEdit(BOB, "Unaccepted edit")).toBe("false");
    expect(await memoryStore.acceptStoryContribution(BOB, story.id)).not.toBeNull();
    expect(serviceEdit(BOB, "Accepted editor edit")).toBe("true");
    for (const [role, status] of [["contributor", "accepted"], ["editor", "removed"]]) {
      truth(`update public.night_story_contributors set role='${role}',status='${status}'
        where story_id='${story.id}' and profile_id='${BOB}' returning story_id`);
      expect(serviceEdit(BOB, "Refused edit")).toBe("false");
      expect(truth(`select title from public.night_stories where id='${story.id}'`)).toBe("Accepted editor edit");
    }
    expect(serviceEdit(CAROL, "Stranger edit")).toBe("false");
    for (const [role, sub] of [["anon", null], ["authenticated", ALICE], ["authenticated", BOB]] as const) {
      for (const statement of [
        edit(ALICE, "Browser edit"),
        `select public.create_plan_recap_atomic('${ALICE}','00000000-0000-4000-8000-000000000000',
          'Browser recap',now(),'[]'::jsonb)`,
      ]) {
        const refused = requireSession().sql(statement, { asRole: role, sub });
        expect(refused.ok).toBe(false);
        expect(refused.err).toMatch(/permission denied for function/);
      }
    }
    expect(serviceEdit(ALICE, "Final host edit")).toBe("true");
    expect(truth(`select title from public.night_stories where id='${story.id}'`)).toBe("Final host edit");
  });

  it("the memory list is the caller's own: anonymous is refused, B sees none of A's, A sees hers", async () => {
    const anonymous = await defined(handlers.listMemories)(request("/api/night-memories"), context({}));
    expect(anonymous.status).toBe(401);

    const bob = await defined(handlers.listMemories)(request("/api/night-memories", { bearer: BEARER_BOB }), context({}));
    expect(bob.status).toBe(200);
    expect((await readJson<{ memories: Array<{ id: string }> }>(bob)).memories.map((row) => row.id))
      .not.toContain(ALICE_MEMORY);

    const alice = await defined(handlers.listMemories)(request("/api/night-memories", { bearer: BEARER_ALICE }), context({}));
    expect(alice.status).toBe(200);
    expect((await readJson<{ memories: Array<{ id: string }> }>(alice)).memories.map((row) => row.id))
      .toContain(ALICE_MEMORY);
  });

  it("A's Moments answer only to A, and B can neither read nor add to that Memory", async () => {
    const anonymous = await defined(handlers.listMoments)(
      request(`/api/night-memories/${ALICE_MEMORY}/moments`),
      context({ id: ALICE_MEMORY }),
    );
    expect(anonymous.status).toBe(401);

    const bob = await defined(handlers.listMoments)(
      request(`/api/night-memories/${ALICE_MEMORY}/moments`, { bearer: BEARER_BOB }),
      context({ id: ALICE_MEMORY }),
    );
    expect(bob.status).toBe(200);
    expect((await readJson<{ moments: unknown[] }>(bob)).moments).toEqual([]);

    const alice = await defined(handlers.listMoments)(
      request(`/api/night-memories/${ALICE_MEMORY}/moments`, { bearer: BEARER_ALICE }),
      context({ id: ALICE_MEMORY }),
    );
    expect(alice.status).toBe(200);
    const mine = await readJson<{ moments: Array<{ id: string; mediaObjectKey?: string }> }>(alice);
    expect(mine.moments.map((row) => row.id)).toEqual([ALICE_MOMENT]);

    const intruded = await defined(handlers.addMoment)(
      request(`/api/night-memories/${ALICE_MEMORY}/moments`, {
        bearer: BEARER_BOB,
        body: { kind: "event", caption: "not mine" },
      }),
      context({ id: ALICE_MEMORY }),
    );
    expect(intruded.status).toBe(400);
    expect(truth(`select count(*) from public.night_moments where memory_id = '${ALICE_MEMORY}'`)).toBe("1");
  });

  it("a contributor's unconsented Moment in A's Memory stays out of A's Moment list", async () => {
    // October 2026 audit: a Story contributor's private Moment lands in the
    // host's Memory, and the workspace withholds it until consent. The Memory
    // list must not hand the host its caption and a signed photo URL anyway.
    const contributed = "f3000000-0000-4000-8000-0000000000c1";
    const secret = "BOB-PRIVATE-CAPTION rooftop at midnight";
    const object = `night-moments/${BOB}/${ALICE_MEMORY}/photo.webp`;
    truth(`insert into public.night_moments (id, memory_id, owner_id, kind, caption, media_object_key)
      values ('${contributed}', '${ALICE_MEMORY}', '${BOB}', 'photo', '${secret}', '${object}')
      returning id`);
    try {
      const alice = await defined(handlers.listMoments)(
        request(`/api/night-memories/${ALICE_MEMORY}/moments`, { bearer: BEARER_ALICE }),
        context({ id: ALICE_MEMORY }),
      );
      expect(alice.status).toBe(200);
      const body = await readJson<{ moments: Array<{ id: string }> }>(alice);
      expect(body.moments.map((row) => row.id)).toEqual([ALICE_MOMENT]);
      expect(JSON.stringify(body)).not.toContain(secret);
      expect(JSON.stringify(body)).not.toContain(object);
    } finally {
      truth(`delete from public.night_moments where id = '${contributed}' returning id`);
    }
  });

  it("Plan recap replay excludes a contributor's unconsented Moment", async () => {
    const memoryStore = await import("@/lib/nightMemoryStore");
    const { POST } = await import("@/app/api/plans/[id]/recap/route");
    const completed = await completedPlanRecap({ owner: ALICE, title: "Private recap replay", stops: ROUTE.map((stop, index) => ({ ...stop, venueName: `Pub ${index + 1}` })) });
    const { planId, recap } = completed;
    const save = () => POST(request(`/api/plans/${planId}/recap`, {
      bearer: BEARER_ALICE,
      body: { memberToken: completed.memberToken, recap },
    }), { params: Promise.resolve({ id: planId }) });
    const [initial, concurrentRetry] = await Promise.all([save(), save()]);
    expect(initial.status).toBe(201);
    expect(concurrentRetry.status).toBe(201);
    const saved = await readJson<{ memory: { id: string }; moments: Array<{ id: string }> }>(initial);
    expect(saved.moments).toHaveLength(3);
    const retried = await readJson<{ memory: { id: string }; moments: Array<{ id: string }> }>(concurrentRetry);
    expect(retried.memory.id).toBe(saved.memory.id);
    expect(retried.moments.map((moment) => moment.id).sort()).toEqual(saved.moments.map((moment) => moment.id).sort());
    expect(truth(`select count(*) from public.night_memories where owner_id='${ALICE}'
      and plan_completion_id='${completed.completion.id}'`)).toBe("1");
    const story = await memoryStore.createNightStory(ALICE, {
      memoryId: saved.memory.id, title: "Shared Story",
    });
    if (!story) throw new Error("Story fixture failed");
    expect(await memoryStore.upsertStoryContributor(ALICE, story.id, {
      handle: "bobpm", role: "contributor",
    })).not.toBeNull();
    expect(await memoryStore.acceptStoryContribution(BOB, story.id)).not.toBeNull();
    const secret = "BOB-PRIVATE-RECAP-CAPTION";
    const contributed = await memoryStore.addStoryMoment(BOB, story.id, {
      kind: "event", caption: secret,
    });
    if (!contributed) throw new Error("Contributor Moment fixture failed");
    const owned = await memoryStore.addNightMoment(ALICE, saved.memory.id, {
      kind: "event", caption: "Alice keeps this Moment",
    });
    if (!owned) throw new Error("Owner Moment fixture failed");

    const replay = await save();
    expect(replay.status).toBe(201);
    const body = await readJson<{ memory: { id: string }; moments: Array<{ id: string }> }>(replay);
    expect(body.memory.id).toBe(saved.memory.id);
    expect(body.moments.map((moment) => moment.id).sort()).toEqual(
      [...saved.moments.map((moment) => moment.id), owned.id].sort(),
    );
    expect(JSON.stringify(body)).not.toContain(secret);
    const contributorView = await memoryStore.getNightStoryWorkspace(BOB, story.id);
    expect(contributorView?.moments).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: contributed.id, caption: secret, consent: "pending" }),
    ]));
  });

  it("Bob holding Alice's host seat cannot save her finished Plan as his Night Memory", async () => {
    const { POST } = await import("@/app/api/plans/[id]/recap/route");
    const { planId, memberToken, recap, completion } = await completedPlanRecap({ owner: ALICE, title: "Alice's own night", stops: ROUTE.map((stop, index) => ({ ...stop, venueName: `Pub ${index + 1}` })) });
    const response = await POST(request(`/api/plans/${planId}/recap`, { bearer: BEARER_BOB, body: { memberToken, recap } }), { params: Promise.resolve({ id: planId }) });
    expect(response.status).toBe(403);
    expectNoDisclosure(await readJson(response), ["Alice's own night", "Pub 1"]);
    expect(truth(`select count(*) from public.night_memories where plan_completion_id='${completion.id}'`)).toBe("0");
  });

  it("only the owner may describe a photo Moment", async () => {
    const bob = await defined(handlers.altText)(
      request(`/api/night-moments/${ALICE_MOMENT}/alt-text`, {
        method: "PATCH",
        bearer: BEARER_BOB,
        body: { altText: "bob was here" },
      }),
      context({ id: ALICE_MOMENT }),
    );
    expect(bob.status).toBe(403);
    expect(truth(`select coalesce(alt_text, '') from public.night_moments where id = '${ALICE_MOMENT}'`)).toBe("");

    const alice = await defined(handlers.altText)(
      request(`/api/night-moments/${ALICE_MOMENT}/alt-text`, {
        method: "PATCH",
        bearer: BEARER_ALICE,
        body: { altText: "the bar at closing" },
      }),
      context({ id: ALICE_MOMENT }),
    );
    expect(alice.status, await alice.clone().text()).toBe(200);
  });

  it("B can create her own Memory through the same door", async () => {
    const created = await defined(handlers.createMemory)(
      request("/api/night-memories", { bearer: BEARER_BOB, body: { title: "Bob night" } }),
      context({}),
    );
    console.error("CREATE CREW:", created.status, await created.clone().text());
    expect(created.status, await created.clone().text()).toBe(201);
    bobMemory = (await readJson<{ memory: { id: string } }>(created)).memory.id;
    expect(truth(`select owner_id from public.night_memories where id = '${bobMemory}'`)).toBe(BOB);
  });

  it("at the table: the Moment row answers its owner alone, and no browser role may write one", async () => {
    expect(visibleRows("authenticated", ALICE, `select count(*) from public.night_moments where id = '${ALICE_MOMENT}'`)).toBe(1);
    expect(visibleRows("authenticated", BOB, `select count(*) from public.night_moments where id = '${ALICE_MOMENT}'`)).toBe(0);
    expect(visibleRows("anon", null, `select count(*) from public.night_moments where id = '${ALICE_MOMENT}'`)).toBe(0);

    for (const [role, sub] of [["anon", null], ["authenticated", ALICE], ["authenticated", BOB]] as const) {
      const captioned = attemptAsRole(role, sub, `update public.night_moments set caption = 'rewritten' where id = '${ALICE_MOMENT}'`);
      expect(captioned.ok ? truth(`select caption from public.night_moments where id = '${ALICE_MOMENT}'`) : "refused")
        .not.toBe("rewritten");
      const inserted = attemptAsRole(
        role,
        sub,
        `insert into public.night_moments (id, memory_id, owner_id, kind, caption) values (gen_random_uuid(), '${ALICE_MEMORY}', '${sub ?? ALICE}', 'event', 'forged')`,
      );
      expect(inserted.ok).toBe(false);
      const deleted = attemptAsRole(role, sub, `delete from public.night_moments where id = '${ALICE_MOMENT}'`);
      expect(deleted.ok ? truth(`select count(*) from public.night_moments where id = '${ALICE_MOMENT}'`) : "1").toBe("1");
    }
  });

  it("at the bucket: the upload object is invisible to every browser role, its owner included, because only a server-minted signed URL serves it", async () => {
    for (const [role, sub] of [["anon", null], ["authenticated", ALICE], ["authenticated", BOB]] as const) {
      expect(visibleRows(role, sub, `select count(*) from storage.objects where name = '${ALICE_MOMENT_OBJECT}'`)).toBe(0);
      const moved = attemptAsRole(role, sub, `update storage.objects set name = 'stolen.jpg' where name = '${ALICE_MOMENT_OBJECT}'`);
      expect(moved.ok ? truth(`select count(*) from storage.objects where name = '${ALICE_MOMENT_OBJECT}'`) : "1").toBe("1");
      const removed = attemptAsRole(role, sub, `delete from storage.objects where name = '${ALICE_MOMENT_OBJECT}'`);
      expect(removed.ok ? truth(`select count(*) from storage.objects where name = '${ALICE_MOMENT_OBJECT}'`) : "1").toBe("1");
    }
  });
});

type PriceSubmitBody = {
  ok?: boolean;
  confirmationOutcome?: { status: string; confirmation?: { confirmationId: string }; dropIds?: string[] };
  pintTrust?: string;
  price?: { priceGbp: number };
};

/**
 * A price as a real client sends it since 7 Sept 2026: multipart, carrying the
 * photo of the bill the route refuses a price without (lib/pintDropReceipt.ts).
 * The bytes are a tiny real JPEG, which is what the upload path sniffs for.
 */
async function submitPrice(
  bearer: string | undefined,
  venueId: string,
  priceGbp: number,
  options: { receipt?: boolean } = {},
): Promise<Response> {
  const form = new FormData();
  form.set("venueId", venueId);
  form.set("drinkCategory", "beer");
  form.set("priceGbp", String(priceGbp));
  if (options.receipt !== false) {
    // A REAL receipt, because this suite reaches the real upload path: a
    // four-byte JPEG sniffs correctly and then dies inside sharp
    // ("VipsJpeg: JPEG datastream contains no image"), which answered 503 and
    // read as a broken permission rule (__tests__/helpers/billFixture.ts).
    form.set("receipt_photo", billFixtureFile());
  }
  return defined(handlers.priceSubmit)(
    request("/api/price-submit", { bearer, form }),
    context({}),
  );
}

/**
 * THE PRIVATE PROFILE CARD (migration 0154, the account-privacy wave).
 *
 * The cells run in file order over one shared account, because the choice is
 * state: Alice writes her card, the control cell reads it public, she turns it
 * private through her own door, and every role reads it again.
 *
 * WHAT THIS DOES NOT MEASURE, named rather than left to be discovered: the
 * Social BLOCK. Carol is a mutual follower Alice has blocked, so by the follow
 * graph she is a mate and this seam answers her the full card. A block lives in
 * the Social product-account graph keyed on profile ids (`social_blocks`), a
 * different identity space from the follow-handle graph the seam reads, and it
 * does not hide a PUBLIC profile card from a blocked account either, so this
 * wave neither opens that door nor closes it. Folding it in is its own slice
 * with its own cells, and asserting Carol's answer here would write the gap
 * down as intent.
 */
describe("private profile card: read", () => {
  const PROFILE_HANDLE = "alicepm";
  const WITHHELD = ["Alice-withheld-bio", "Camden", "Alice-withheld-work"];

  type CardBody = {
    projection?: string;
    profile?: Record<string, unknown> | null;
    socialLinks?: unknown[];
  };

  async function readCard(bearer?: string): Promise<{ status: number; raw: string; body: CardBody }> {
    const response = await defined(handlers.readProfile)(
      request(`/api/profiles/${PROFILE_HANDLE}`, bearer ? { bearer } : {}),
      context({ handle: PROFILE_HANDLE }),
    );
    const raw = await response.text();
    return { status: response.status, raw, body: JSON.parse(raw) as CardBody };
  }

  it("A authors her card through her own door, and every role reads it while it is public", async () => {
    const authored = await defined(handlers.writeProfile)(
      request(`/api/profiles/${PROFILE_HANDLE}`, {
        bearer: BEARER_ALICE,
        method: "PATCH",
        body: {
          displayName: "Alice PM",
          bio: "Alice-withheld-bio",
          homeCity: "Camden",
          workplace: "Alice-withheld-work",
        },
      }),
      context({ handle: PROFILE_HANDLE }),
    );
    expect(authored.status).toBe(200);

    for (const bearer of [undefined, BEARER_DAVE, BEARER_BOB, BEARER_ALICE]) {
      const card = await readCard(bearer);
      expect(card.status).toBe(200);
      expect(card.body.projection).toBe("full");
      expect(card.body.profile?.bio).toBe("Alice-withheld-bio");
    }
  });

  it("only A may turn her account private, and a stranger's attempt moves nothing", async () => {
    const dave = await defined(handlers.writeProfile)(
      request(`/api/profiles/${PROFILE_HANDLE}`, {
        bearer: BEARER_DAVE,
        method: "PATCH",
        body: { visibility: "private" },
      }),
      context({ handle: PROFILE_HANDLE }),
    );
    expect(dave.status).toBe(403);
    expect(truth(`select visibility from public.profiles where handle = '${PROFILE_HANDLE}'`))
      .toBe("public");

    const alice = await defined(handlers.writeProfile)(
      request(`/api/profiles/${PROFILE_HANDLE}`, {
        bearer: BEARER_ALICE,
        method: "PATCH",
        body: { visibility: "private" },
      }),
      context({ handle: PROFILE_HANDLE }),
    );
    expect(alice.status).toBe(200);
    expect(truth(`select visibility from public.profiles where handle = '${PROFILE_HANDLE}'`))
      .toBe("private");
  });

  it("anonymous and an unrelated account get the limited card and nothing withheld", async () => {
    for (const bearer of [undefined, BEARER_DAVE]) {
      const card = await readCard(bearer);
      expect(card.status).toBe(200);
      expect(card.body.projection).toBe("limited");
      // Asserted over the WHOLE serialized body rather than the fields a reader
      // remembered to check.
      for (const leak of WITHHELD) expect(card.raw).not.toContain(leak);
      expect(card.body.socialLinks).toEqual([]);
      // Still recognisable, which is the point of a limited card rather than a
      // 404: a friend has to know whose profile they have reached.
      expect(card.body.profile?.handle).toBe(PROFILE_HANDLE);
      expect(card.body.profile?.visibility).toBe("private");
    }
  });

  it("the owner and a friend get the full card", async () => {
    for (const bearer of [BEARER_ALICE, BEARER_BOB]) {
      const card = await readCard(bearer);
      expect(card.body.projection).toBe("full");
      expect(card.body.profile?.bio).toBe("Alice-withheld-bio");
      expect(card.body.profile?.workplace).toBe("Alice-withheld-work");
    }
  });

  it("at the table: no browser role reads another account's row, choice included", () => {
    expect(
      visibleRows("anon", null, `select count(*) from public.profiles where handle = '${PROFILE_HANDLE}'`),
    ).toBe(0);
    expect(
      visibleRows("authenticated", DAVE, `select count(*) from public.profiles where handle = '${PROFILE_HANDLE}'`),
    ).toBe(0);
    // Alice's own row is hers to read, which is what 0067's owner policy says.
    expect(
      visibleRows("authenticated", ALICE, `select count(*) from public.profiles where handle = '${PROFILE_HANDLE}'`),
    ).toBe(1);
    // 0265: but not what a reporter or a moderator wrote about her.
    for (const column of ["avatar_report_reason", "avatar_moderator_note", "cover_report_reason", "cover_moderator_note"]) {
      const read = attemptAsRole("authenticated", ALICE, `select ${column} from public.profiles where id = '${ALICE_PROFILE}'`);
      expect(read.ok, column).toBe(false);
      expect(read.err, column).toMatch(/permission denied/i);
    }
  });

  it("at the table: a user JWT cannot insert a profile or rewrite a server-owned column, and the route still can", async () => {
    const stamp = `
      select handle || '|' || coalesce(founding_member_number::text, '') || '|' ||
        coalesce(avatar_moderation_state, '') || '|' || avatar_report_count::text || '|' ||
        coalesce(avatar_moderator_note, '')
      from public.profiles where id = '${ALICE_PROFILE}'
    `;
    const before = truth(stamp);
    const writes = [
      `update public.profiles set handle = 'support' where id = '${ALICE_PROFILE}'`,
      `update public.profiles set founding_member_number = 7 where id = '${ALICE_PROFILE}'`,
      `update public.profiles set avatar_moderation_state = 'approved' where id = '${ALICE_PROFILE}'`,
      `update public.profiles set avatar_report_count = 99 where id = '${ALICE_PROFILE}'`,
      `update public.profiles set avatar_moderator_note = 'cleared' where id = '${ALICE_PROFILE}'`,
      `delete from public.profiles where id = '${ALICE_PROFILE}'`,
    ];
    for (const [role, sub] of [["anon", null], ["authenticated", DAVE], ["authenticated", ALICE]] as const) {
      for (const statement of writes) {
        const attempted = attemptAsRole(role, sub, statement);
        expect(attempted.ok, attempted.err).toBe(false);
        expect(attempted.err).toMatch(/permission denied/i);
      }
      const inserted = attemptAsRole(
        role,
        sub,
        `insert into public.profiles (id, handle) values ('e5e5e5e5-e5e5-4e5e-8e5e-e5e5e5e5e5e5', 'burneddoor')`,
      );
      expect(inserted.ok, inserted.err).toBe(false);
      expect(inserted.err).toMatch(/permission denied/i);
    }
    expect(truth(`select count(*) from public.profiles where handle = 'burneddoor'`)).toBe("0");
    expect(truth(stamp)).toBe(before);

    const server = requireSession().sql(
      `update public.profiles set bio = bio where id = '${ALICE_PROFILE}'`,
      { asRole: "service_role" },
    );
    expect(server.ok, server.err).toBe(true);

    const routed = await defined(handlers.writeProfile)(
      request(`/api/profiles/${PROFILE_HANDLE}`, {
        bearer: BEARER_ALICE,
        method: "PATCH",
        body: { bio: "Alice-withheld-bio" },
      }),
      context({ handle: PROFILE_HANDLE }),
    );
    expect(routed.status).toBe(200);
  });

  it("A can turn it back, and the card is whole again", async () => {
    const restored = await defined(handlers.writeProfile)(
      request(`/api/profiles/${PROFILE_HANDLE}`, {
        bearer: BEARER_ALICE,
        method: "PATCH",
        body: { visibility: "public" },
      }),
      context({ handle: PROFILE_HANDLE }),
    );
    expect(restored.status).toBe(200);
    const card = await readCard();
    expect(card.body.projection).toBe("full");
    expect(card.body.profile?.bio).toBe("Alice-withheld-bio");
  });
});

// Local proof of the Confirm write. Vercel preview bundles for project
// chengdu inline the production Supabase host, so this file never calls a
// preview or pubmaxxing.com. A signed-in match sets pintTrust to confirmed.
// A different figure leaves it disputed. A logged-out caller gets 401 and
// neither browser role can insert a pint_drops row.
describe("timed deal permissions", () => {
  const VISIBLE = "ea000000-0000-4000-8000-000000000001";
  const HIDDEN = "ea000000-0000-4000-8000-000000000002";
  const EXPIRED = "ea000000-0000-4000-8000-000000000003";
  const PATH = "/api/deal-prices";
  const ADMIN_PATH = "/api/admin/deal-prices";
  const staff = { "x-admin-token": MODERATOR_TOKEN };
  const input = {
    venueId: PRICE_VENUE, drinkCategory: "beer", drink: "Matrix contribution", measure: "pint",
    priceGbp: 4.5, schedule: { days: [1, 2], start: "16:00", end: "19:00" },
    endDate: null, conditions: "With a meal",
  };
  let deals: typeof import("@/app/api/deal-prices/route");
  let adminDeals: typeof import("@/app/api/admin/deal-prices/route");
  let ownerActor: string;

  function state(): string {
    return truth(`select jsonb_build_array(
      (select coalesce(jsonb_agg(to_jsonb(d) order by id), '[]') from public.deal_prices d),
      (select coalesce(jsonb_agg(to_jsonb(r) order by deal_id, actor_hash), '[]') from public.deal_price_reports r)
    )::text`);
  }

  function revision(): string {
    return truth(`select revision from public.deal_prices where id = '${VISIBLE}'`);
  }

  function noIdentity(body: unknown): void {
    expectNoDisclosure(body, [ALICE, BOB, ALICE_PROFILE, BOB_PROFILE, ownerActor, "private-reader-hash"]);
    expect(JSON.stringify(body)).not.toMatch(/"(?:actor|actor_hash|accountId|reviewed_at)"/);
  }

  beforeAll(async () => {
    deals = await import("@/app/api/deal-prices/route");
    adminDeals = await import("@/app/api/admin/deal-prices/route");
    const { pintDropAuthorityKey } = await import("@/lib/pintDropAuthority.server");
    ownerActor = defined(pintDropAuthorityKey(PRICE_VENUE, ALICE));
  });

  beforeEach(() => {
    truth(`delete from public.deal_prices;
      insert into public.deal_prices
        (id, venue_id, drink_category, drink, measure, price_pennies, days, starts_at, ends_at, actor, hidden, end_date, conditions)
      values
        ('${VISIBLE}', '${PRICE_VENUE}', 'beer', 'Visible matrix lager', 'pint', 450, array[1,2], '16:00', '19:00', '${ownerActor}', false, null, 'With a meal'),
        ('${HIDDEN}', '${PRICE_VENUE}', 'beer', 'Hidden matrix lager', 'pint', 500, array[1,2], '16:00', '19:00', '${ownerActor}', true, null, 'Hidden deal condition'),
        ('${EXPIRED}', '${PRICE_VENUE}', 'beer', 'Expired matrix lager', 'pint', 550, array[1,2], '16:00', '19:00', '${ownerActor}', false, '2001-01-01', 'Expired deal condition');
      insert into public.deal_price_reports (deal_id, actor_hash) values ('${VISIBLE}', 'private-reader-hash');
      select 1`);
  });

  it("public readers receive visible prices and hours without hidden, expired or identity data", async () => {
    const before = state();
    for (const bearer of [undefined, BEARER_ALICE, BEARER_BOB]) {
      const response = await deals.GET(request(`${PATH}?venueId=${PRICE_VENUE}`, { bearer }));
      expect(response.status).toBe(200);
      const body = await response.json();
      expect(body.deals).toEqual([expect.objectContaining({
        id: VISIBLE, priceGbp: 4.5, schedule: input.schedule, conditions: "With a meal",
      })]);
      noIdentity(body);
      expectNoDisclosure(body, [HIDDEN, EXPIRED, "Hidden matrix lager", "Expired matrix lager", "Hidden deal condition", "Expired deal condition"]);
      expect(state()).toBe(before);
    }
  });

  it("only verified contributors write, and corrections cannot replace another contributor's deal", async () => {
    for (const bearer of [undefined, GUEST_TOKEN]) {
      const before = state();
      const denied = await deals.POST(request(PATH, { bearer, body: input }));
      expect(denied.status).toBe(401);
      noIdentity(await denied.json());
      expect(state()).toBe(before);
    }
    const ids: string[] = [];
    for (const bearer of [BEARER_ALICE, BEARER_BOB, BEARER_ALICE]) {
      const response = await deals.POST(request(PATH, {
        bearer, body: { ...input, priceGbp: ids.length === 2 ? 5 : 4.5, accountId: DAVE, actor: "forged" },
      }));
      expect(response.status, await response.clone().text()).toBe(201);
      const body = await response.json();
      noIdentity(body);
      ids.push(body.deal.id);
    }
    expect(ids[0]).toBe(ids[2]);
    expect(ids[0]).not.toBe(ids[1]);
    expect(truth(`select price_pennies from public.deal_prices where id = '${ids[1]}'`)).toBe("450");
    expect(truth(`select price_pennies from public.deal_prices where id = '${ids[0]}'`)).toBe("500");
    expect(truth(`select actor from public.deal_prices where id = '${ids[0]}'`)).toBe(ownerActor);
    expect(truth("select count(*) from public.deal_prices where actor = 'forged'")).toBe("0");
    const hiddenCorrection = await deals.POST(request(PATH, {
      bearer: BEARER_ALICE, body: { ...input, drink: "Hidden matrix lager", priceGbp: 5.5 },
    }));
    expect(hiddenCorrection.status).toBe(201);
    const corrected = await hiddenCorrection.json();
    expect(corrected).toMatchObject({ visible: false, deal: { id: HIDDEN, priceGbp: 5.5 } });
    noIdentity(corrected);
    expect(truth(`select hidden::text from public.deal_prices where id = '${HIDDEN}'`)).toBe("true");
  });

  it("readers may report a deal without receiving or changing its private record", async () => {
    const beforeDeals = truth("select jsonb_agg(to_jsonb(d) order by id)::text from public.deal_prices d");
    for (const bearer of [undefined, BEARER_ALICE, BEARER_BOB]) {
      const response = await deals.POST(request(PATH, { bearer, body: { action: "report", id: VISIBLE } }));
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ ok: true });
    }
    expect(truth(`select count(*) from public.deal_price_reports where deal_id = '${VISIBLE}'`)).toBe("2");
    expect(truth("select jsonb_agg(to_jsonb(d) order by id)::text from public.deal_prices d")).toBe(beforeDeals);
    const before = state();
    const missing = await deals.POST(request(PATH, { body: { action: "report", id: UNKNOWN_ID } }));
    expect(missing.status).toBe(404);
    noIdentity(await missing.json());
    expect(state()).toBe(before);
  });

  it("ownership never permits moderator reads or hide, restore and keep decisions", async () => {
    for (const bearer of [undefined, BEARER_ALICE, BEARER_BOB, GUEST_TOKEN]) {
      const before = state();
      const read = await adminDeals.GET(request(ADMIN_PATH, { bearer }));
      expect(read.status).toBe(403);
      const refusal = await read.json();
      noIdentity(refusal);
      expectNoDisclosure(refusal, [VISIBLE, HIDDEN, EXPIRED, "matrix lager"]);
      for (const action of ["hide", "restore", "keep"]) {
        for (const id of [VISIBLE, HIDDEN, UNKNOWN_ID]) {
          const denied = await adminDeals.POST(request(ADMIN_PATH, { bearer, body: { id, action, revision: revision() } }));
          expect(denied.status).toBe(403);
          expect(await denied.json()).toEqual(refusal);
          expect(state()).toBe(before);
        }
      }
      expect(state()).toBe(before);
    }
  });

  it("staff read the queue without identities and decide only the current version", async () => {
    const queue = await adminDeals.GET(request(ADMIN_PATH, { headers: staff }));
    expect(queue.status).toBe(200);
    const body = await queue.json();
    expect(body.deals.map((row: { id: string }) => row.id).sort()).toEqual([VISIBLE, HIDDEN].sort());
    noIdentity(body);
    const stale = revision();
    for (const action of ["hide", "restore", "keep"]) {
      const current = revision();
      const response = await adminDeals.POST(request(ADMIN_PATH, { headers: staff, body: { id: VISIBLE, revision: current, action } }));
      expect(response.status, await response.clone().text()).toBe(200);
      expect(await response.json()).toEqual({ ok: true });
      expect(truth(`select hidden::text from public.deal_prices where id = '${VISIBLE}'`)).toBe(action === "hide" ? "true" : "false");
      expect(revision()).not.toBe(current);
      const before = state();
      const deniedBodies: unknown[] = [];
      for (const id of [VISIBLE, UNKNOWN_ID]) {
        const denied = await adminDeals.POST(request(ADMIN_PATH, { headers: staff, body: { id, revision: stale, action } }));
        expect(denied.status).toBe(409);
        const deniedBody = await denied.json();
        noIdentity(deniedBody);
        expectNoDisclosure(deniedBody, [VISIBLE, HIDDEN, EXPIRED, current, "matrix lager"]);
        deniedBodies.push(deniedBody);
        expect(state()).toBe(before);
      }
      expect(deniedBodies[0]).toEqual(deniedBodies[1]);
    }
  });

  it.each([["anon", null], ["authenticated", ALICE], ["authenticated", BOB]] as const)(
    "at the database: %s %s cannot read, mutate or call a service-only deal RPC",
    async (role, sub) => {
      const before = state();
      for (const table of ["deal_prices", "deal_price_reports"]) {
        const response = await requireSession().rest(`/${table}?select=*`, { sub });
        expect(response.status, response.text).toBe(role === "anon" ? 401 : 403);
        noIdentity(response.body);
        expectNoDisclosure(response.body, [VISIBLE, HIDDEN, EXPIRED, "matrix lager"]);
        expect(truth(`select relrowsecurity::text from pg_class where oid = 'public.${table}'::regclass`)).toBe("true");
      }
      for (const signature of ["report_deal_price(uuid,text)", "moderate_deal_price(uuid,uuid,boolean)", "list_deals_for_review()"]) {
        expect(truth(`select has_function_privilege('${role}', 'public.${signature}', 'execute')::text`)).toBe("false");
        expect(truth(`select has_function_privilege('service_role', 'public.${signature}', 'execute')::text`)).toBe("true");
      }
      const statements = [
        `insert into public.deal_prices (venue_id, drink_category, drink, measure, price_pennies, days, starts_at, ends_at, actor)
          values ('${PRICE_VENUE}', 'beer', 'Forged lager', 'pint', 100, array[1], '16:00', '19:00', 'forged')`,
        `insert into public.deal_price_reports (deal_id, actor_hash) values ('${VISIBLE}', 'forged')`,
        "update public.deal_prices set price_pennies = 100",
        "update public.deal_price_reports set actor_hash = 'forged'",
        "delete from public.deal_price_reports",
        "delete from public.deal_prices",
        `select public.report_deal_price('${VISIBLE}', 'forged')`,
        `select public.moderate_deal_price('${VISIBLE}', '${revision()}', true)`,
        "select count(*) from public.list_deals_for_review()",
      ];
      for (const statement of statements) {
        const result = requireSession().sql(statement, { asRole: role, sub });
        expect(result.ok, statement).toBe(false);
        expect(result.err).toMatch(/permission denied/i);
        expectNoDisclosure(result.out, [ownerActor, "private-reader-hash", ALICE_PROFILE, BOB_PROFILE, VISIBLE, HIDDEN, EXPIRED, "matrix lager"]);
        expect(state()).toBe(before);
      }
    },
  );
});

describe("price observation and its confirmation", () => {
  it("anonymous cannot log a price, and no browser role can insert a drop", async () => {
    const before = truth(`select count(*) from public.pint_drops where venue_id = '${PRICE_VENUE}'`);
    const response = await submitPrice(undefined, PRICE_VENUE, 4.5);
    expect(response.status).toBe(401);
    expect(truth(`select count(*) from public.pint_drops where venue_id = '${PRICE_VENUE}'`)).toBe(before);

    // The route is the write. RLS grants no insert to anon or authenticated,
    // so a logged-out PostgREST call cannot mint the row the route refused.
    for (const [role, sub] of [["anon", null], ["authenticated", ALICE]] as const) {
      const inserted = attemptAsRole(
        role,
        sub,
        `insert into public.pint_drops (id, venue_id, handle, price_gbp, status, visibility) values (gen_random_uuid(), '${PRICE_VENUE}', 'forged', 4.50, 'visible', 'public')`,
      );
      expect(inserted.ok, inserted.err).toBe(false);
      expect(inserted.err).toMatch(/permission denied/i);
    }
    expect(truth(`select count(*) from public.pint_drops where venue_id = '${PRICE_VENUE}'`)).toBe(before);
  });

  it("A's first report waits for a second drinker, and A's second figure is a second price", async () => {
    const first = await submitPrice(BEARER_ALICE, PRICE_VENUE, 4.5);
    expect(first.status, await first.clone().text()).toBe(201);
    const firstBody = await readJson<PriceSubmitBody>(first);
    expect(firstBody.confirmationOutcome?.status).toBe("awaiting_second_drinker");
    // A photo attached is not a bill read (captain 5 Nov 2026): the price
    // lands unchecked, and only the background bill check's match moves it.
    expect(firstBody.pintTrust).toBe("unchecked");
    // The bill check's one write on a match, as `grantBillMatch` makes it.
    truth(
      `update public.pint_drops set price_evidence = 'receipt' where venue_id = '${PRICE_VENUE}' and price_evidence = 'unchecked' and price_gbp is not null`,
    );
    expect(truth(
      `select count(*) from public.pint_drops where venue_id = '${PRICE_VENUE}' and price_evidence = 'receipt'`,
    )).toBe("1");

    // A second REPORT, not a second tap: a different figure, so the
    // duplicate-tap window (battle test D10) leaves it alone. Since 7 Sept 2026
    // the drop lane's agreement is EXACT, so 4.50 and 4.60 are two prices this
    // pub holds rather than one repeated report, and the outcome says so with
    // ONE drinker behind them. Trust stays unconfirmed. A mismatch is not a
    // confirmation.
    const repeat = await submitPrice(BEARER_ALICE, PRICE_VENUE, 4.6);
    expect(repeat.status, await repeat.clone().text()).toBe(201);
    const repeatBody = await readJson<PriceSubmitBody>(repeat);
    expect(repeatBody.confirmationOutcome).toMatchObject({
      status: "price_disagrees",
      prices: [4.5, 4.6],
      reporters: 1,
    });
    expect(repeatBody.pintTrust).toBe("disputed");
    expect(repeatBody.pintTrust).not.toBe("confirmed");
    expect(truth(
      `select count(*) from public.pint_drops where venue_id = '${PRICE_VENUE}' and confirmation_id is not null`,
    )).toBe("0");
  });

  it("B's independent report confirms the pair, and both rows carry one confirmation", async () => {
    const second = await submitPrice(BEARER_BOB, PRICE_VENUE, 4.5);
    expect(second.status, await second.clone().text()).toBe(201);
    const body = await readJson<PriceSubmitBody>(second);
    expect(body.confirmationOutcome?.status).toBe("confirmed");
    expect(body.pintTrust).toBe("confirmed");
    const confirmationId = body.confirmationOutcome?.confirmation?.confirmationId ?? "";
    expect(confirmationId).toMatch(/[0-9a-f-]{36}/);
    expect(truth(
      `select count(distinct handle) from public.pint_drops where confirmation_id = '${confirmationId}'`,
    )).toBe("2");
    expect(truth(
      `select count(*) from public.pint_drops where confirmation_id = '${confirmationId}'`,
    )).toBe("2");
  });

  it("A's own observation is versioned newer-wins under her actor, and B's row is not hers to move", async () => {
    const older = await submitPrice(BEARER_ALICE, SECOND_PRICE_VENUE, 4.8);
    expect(older.status, await older.clone().text()).toBe(201);
    const newer = await submitPrice(BEARER_ALICE, SECOND_PRICE_VENUE, 4.6);
    expect(newer.status, await newer.clone().text()).toBe(201);
    expect(truth(
      `select string_agg(price_pennies::text, ',') from public.community_prices where venue_id = '${SECOND_PRICE_VENUE}' and actor = 'profile:${ALICE_PROFILE}' and hidden_at is null`,
    )).toBe("460");

    const bobs = await submitPrice(BEARER_BOB, SECOND_PRICE_VENUE, 5.2);
    expect(bobs.status, await bobs.clone().text()).toBe(201);
    // Two actors, two rows; neither write touched the other's figure.
    expect(truth(
      `select string_agg(price_pennies::text, ',' order by actor) from public.community_prices where venue_id = '${SECOND_PRICE_VENUE}' and hidden_at is null`,
    )).toBe("460,520");

    // At the table, a browser JWT cannot rewrite a price row at all.
    const bobsRowId = truth(
      `select id from public.community_prices where venue_id = '${SECOND_PRICE_VENUE}' and actor = 'profile:${BOB_PROFILE}'`,
    );
    for (const sub of [ALICE, BOB]) {
      const rewritten = attemptAsRole("authenticated", sub, `update public.community_prices set price_pennies = 100 where id = '${bobsRowId}'`);
      expect(rewritten.ok ? truth(`select price_pennies from public.community_prices where id = '${bobsRowId}'`) : "refused")
        .not.toBe("100");
    }
  });

  it("at the table: a browser cannot read a Pint Drop, a visit report, or a contributor handle", async () => {
    expect(truth(`select handle from public.pint_drops where id = '${ANON_DROP}'`)).toBe("secret_author");

    const drops = await requireSession().rest(
      `/pint_drops?select=handle,moderator_note,receipt_photo_key&id=eq.${ANON_DROP}`,
      { sub: BOB },
    );
    expect(drops.status).toBeGreaterThanOrEqual(400);
    expect(JSON.stringify(drops.body)).not.toContain("secret_author");
    expect(JSON.stringify(drops.body)).not.toContain("staff-only-note");
    const anonymousDrops = await requireSession().rest(`/pint_drops?select=handle&id=eq.${ANON_DROP}`);
    expect(anonymousDrops.status).toBeGreaterThanOrEqual(400);
    expect(JSON.stringify(anonymousDrops.body)).not.toContain("secret_author");

    const tableRead = attemptAsRole(
      "authenticated",
      BOB,
      `select handle from public.pint_drops where id = '${ANON_DROP}'`,
    );
    expect(tableRead.ok, tableRead.err).toBe(false);
    expect(tableRead.err).toMatch(/permission denied/i);

    const reports = await requireSession().rest(
      `/structured_visit_reports?select=handle,moderator_note&id=eq.${VISIT_REPORT}`,
      { sub: BOB },
    );
    expect(reports.status).toBeGreaterThanOrEqual(400);
    expect(JSON.stringify(reports.body)).not.toContain("secret_author");
    expect(JSON.stringify(reports.body)).not.toContain("staff-only-note");

    const contributor = await requireSession().rest(
      `/community_prices?select=contributor_handle&id=eq.${VISIBLE_PRICE}`,
      { sub: BOB },
    );
    expect(contributor.status).toBeGreaterThanOrEqual(400);
    expect(JSON.stringify(contributor.body)).not.toContain("secret_author");

    const prices = await requireSession().rest(
      `/community_prices?select=id,price_pennies&venue_id=in.(${PRICE_VENUE},${DOOR_VENUE})`,
      { sub: BOB },
    );
    expect(prices.status).toBe(200);
    const priceRows = prices.body as Array<{ id: string; price_pennies: number }>;
    expect(priceRows.map((row) => row.id)).not.toContain(HIDDEN_PRICE);
    expect(priceRows).toContainEqual({ id: VISIBLE_PRICE, price_pennies: 450 });
    const actorColumn = await requireSession().rest(`/community_prices?select=actor&venue_id=eq.${PRICE_VENUE}`, { sub: BOB });
    expect(actorColumn.status).toBeGreaterThanOrEqual(400);
    const hiddenColumn = await requireSession().rest(`/community_prices?select=hidden_at&venue_id=eq.${PRICE_VENUE}`, { sub: BOB });
    expect(hiddenColumn.status).toBeGreaterThanOrEqual(400);
  });
});

describe("moderator actions", () => {
  it("owning the drop is not a moderator credential: confirm, restore and the review lanes refuse A and B", async () => {
    const logged = await submitPrice(BEARER_ALICE, MODERATOR_VENUE, 5.1);
    expect(logged.status, await logged.clone().text()).toBe(201);
    const aliceDrop = truth(
      `select id from public.pint_drops where venue_id = '${MODERATOR_VENUE}' and handle = 'alicepm' order by created_at limit 1`,
    );
    expect(aliceDrop).toMatch(/[0-9a-f-]{36}/);
    for (const bearer of [undefined, BEARER_ALICE, BEARER_BOB]) {
      const confirmed = await defined(handlers.pintDrops)(
        request("/api/pint-drops", { bearer, body: { action: "confirm", id: aliceDrop } }),
        context({}),
      );
      expect(confirmed.status).toBe(403);
      const restored = await defined(handlers.pintDrops)(
        request("/api/pint-drops", { bearer, body: { action: "restore", id: HIDDEN_DROP } }),
        context({}),
      );
      expect(restored.status).toBe(403);
      const lane = await defined(handlers.pintDropsRead)(
        request("/api/pint-drops?status=hidden", { bearer }),
        context({}),
      );
      expect(lane.status).toBe(403);
      const priceHide = await defined(handlers.adminPrices)(
        request("/api/admin/community-prices", { bearer, body: { action: "hide", id: HIDDEN_PRICE } }),
        context({}),
      );
      expect([401, 403]).toContain(priceHide.status);
    }
    expect(truth(`select status from public.pint_drops where id = '${HIDDEN_DROP}'`)).toBe("hidden");
    expect(truth(`select confirmation_id is null from public.pint_drops where id = '${aliceDrop}'`)).toBe("true");

    // The real credential, and only it, opens the door.
    const moderated = await defined(handlers.pintDrops)(
      request("/api/pint-drops", {
        body: { action: "confirm", id: aliceDrop },
        headers: { "x-admin-token": MODERATOR_TOKEN },
      }),
      context({}),
    );
    expect(moderated.status, await moderated.clone().text()).toBe(200);
    expect(truth(`select confirmation_basis from public.pint_drops where id = '${aliceDrop}'`)).toBe("moderator");
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// The wider matrix: the roles and resources the first cut did not reach.
//
// Astra's delta audit (6 Sep 2026, F07) read the Supabase advisor and found
// `rls_enabled_no_policy` on a set of tables that are service-mediated by
// design: `conversations`, `messages`, and the whole Social Crew family. A
// table with RLS on and no policy is refused to every browser role, which is
// the STRONGEST table answer there is; what it does not tell anybody is
// whether the ROUTE in front of it gates correctly, because the route holds
// the service-role key and RLS never runs for it. So the answer to that
// advisory is not a policy. It is this: the route door, asserted per role, per
// resource, with reads and writes separated.
//
// SEVEN ROLES. owner (Alice), invited participant (Bob, who holds a pending
// invitation and then a seat), guest (a device RSVP seat: a Plan capability
// token bound to no account), unrelated user (Dave), removed member (Bob,
// after his seat is taken), blocked user (Carol, who differs from Bob ONLY by
// the block) and staff (the `ADMIN_TOKEN` moderator, already asserted above).
//
// THREE RULES EVERY DENIED CELL IS HELD TO. A refusal answers the honest
// status; it leaks no protected metadata, which is asserted over the WHOLE
// serialized body rather than over the fields a reader remembered to check;
// and it has no side effect, which is asserted as a truth read of the row it
// was aimed at, taken before and after.

/** Every id-shaped thing a refusal may never disclose. */
const CREW_SECRETS = ["Alice crew night", "Alice private line", "Bob private line"];

function expectNoDisclosure(body: unknown, secrets: readonly string[] = CREW_SECRETS): void {
  const serialized = JSON.stringify(body ?? null);
  for (const secret of secrets) expect(serialized).not.toContain(secret);
}

function crewRequest(
  path: string,
  options: { bearer?: string; body?: Record<string, unknown>; method?: string; key?: string; headers?: Record<string, string> } = {},
): Request {
  const key = options.key ?? `pm-crew-${Math.random().toString(16).slice(2)}-${Date.now()}`;
  return request(path, { ...options, key });
}

/** State the Crew cells build up, in file order, through the real routes. */
const crew: { id: string; bobMemberId: string; bobInvitationId: string; carolInvitationId: string } = {
  id: "",
  bobMemberId: "",
  bobInvitationId: "",
  carolInvitationId: "",
};
const crewChatWrite = (bearer: string, chatLink: string | null, expectedChatRevision: number) => defined(handlers.updateCrew)(
  crewRequest(`/api/social/crews/${crew.id}`, { bearer, method: "PATCH", body: { chatLink, expectedChatRevision } }),
  context({ crewId: crew.id }),
);

describe("Social Crew: the owner builds it through the real doors", () => {
  it("only the account holding the Plan's host seat may raise a Crew over it", async () => {
    // Dave has an account and no seat: the create is not his to make, and the
    // Plan is untouched by the attempt.
    const refused = await defined(handlers.createCrew)(
      crewRequest("/api/social/crews", {
        bearer: BEARER_DAVE,
        headers: { [CREW_HOST_HEADER]: "pm-crew-plan-host-capability-dave" },
        body: { planId: CREW_PLAN_ID, visibility: "private" },
      }),
      context({}),
    );
    expect(refused.status).toBeGreaterThanOrEqual(400);
    expectNoDisclosure(await readJson(refused));
    expect(
      truth(`select social_owner_account_id is null from public.plans where id = '${CREW_PLAN_ID}'`),
    ).toBe("true");

    const created = await defined(handlers.createCrew)(
      crewRequest("/api/social/crews", {
        bearer: BEARER_ALICE,
        headers: { [CREW_HOST_HEADER]: CREW_HOST_CAPABILITY },
        body: { planId: CREW_PLAN_ID, visibility: "private" },
      }),
      context({}),
    );
    expect(created.status, await created.clone().text()).toBe(201);
    const body = await readJson<{ crewId?: string }>(created);
    crew.id = String(body.crewId ?? "");
    expect(crew.id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("the owner reads her Crew and every other role reads nothing", async () => {
    const owner = await defined(handlers.readCrew)(
      crewRequest(`/api/social/crews/${crew.id}`, { bearer: BEARER_ALICE }),
      context({ crewId: crew.id }),
    );
    expect(owner.status, await owner.clone().text()).toBe(200);

    // Dave is unrelated, Carol is blocked, and anonymous holds nothing. All
    // three get the same answer, so the refusal cannot be read as a membership
    // oracle, and none of them carries the Crew's own words.
    for (const bearer of [undefined, BEARER_DAVE, BEARER_CAROL]) {
      const response = await defined(handlers.readCrew)(
        crewRequest(`/api/social/crews/${crew.id}`, { bearer }),
        context({ crewId: crew.id }),
      );
      expect(response.status).toBeGreaterThanOrEqual(400);
      expectNoDisclosure(await readJson(response));
    }
  });

  it("a Crew id that names nothing answers exactly as a Crew somebody else owns", async () => {
    const unknown = await defined(handlers.readCrew)(
      crewRequest(`/api/social/crews/${UNKNOWN_ID}`, { bearer: BEARER_DAVE }),
      context({ crewId: UNKNOWN_ID }),
    );
    const foreign = await defined(handlers.readCrew)(
      crewRequest(`/api/social/crews/${crew.id}`, { bearer: BEARER_DAVE }),
      context({ crewId: crew.id }),
    );
    expect(unknown.status).toBe(foreign.status);
  });
});

describe("Social Crew: invitation, acceptance and the block", () => {
  it("only the owner may invite, and a blocked account cannot be invited at all", async () => {
    const byStranger = await defined(handlers.inviteToCrew)(
      crewRequest(`/api/social/crews/${crew.id}/invitations`, {
        bearer: BEARER_DAVE,
        body: { targetProfileId: DAVE_PROFILE },
      }),
      context({ crewId: crew.id }),
    );
    expect(byStranger.status).toBeGreaterThanOrEqual(400);
    expect(truth(`select count(*) from public.social_crew_invitations where crew_id = '${crew.id}'`)).toBe("0");

    const blocked = await defined(handlers.inviteToCrew)(
      crewRequest(`/api/social/crews/${crew.id}/invitations`, {
        bearer: BEARER_ALICE,
        body: { targetProfileId: CAROL_PROFILE },
      }),
      context({ crewId: crew.id }),
    );
    expect(blocked.status).toBeGreaterThanOrEqual(400);
    expect(truth(`select count(*) from public.social_crew_invitations where crew_id = '${crew.id}'`)).toBe("0");

    const invited = await defined(handlers.inviteToCrew)(
      crewRequest(`/api/social/crews/${crew.id}/invitations`, {
        bearer: BEARER_ALICE,
        body: { targetProfileId: BOB_PROFILE },
      }),
      context({ crewId: crew.id }),
    );
    expect(invited.status, await invited.clone().text()).toBe(201);
    crew.bobInvitationId = truth(
      `select id from public.social_crew_invitations where crew_id = '${crew.id}' and target_account_id = '${BOB_ACCOUNT}'`,
    );
  });

  it("an invitation is the target's alone: nobody else may spend it, and holding one is not yet a read", async () => {
    expect((await crewChatWrite(BEARER_ALICE, CREW_CHAT_LINK, 0)).status).toBe(200);
    const stolen = await defined(handlers.decideInvitation)(
      crewRequest(`/api/social/crews/${crew.id}/invitations/${crew.bobInvitationId}`, {
        bearer: BEARER_DAVE,
        method: "PATCH",
        body: { action: "accept" },
      }),
      context({ crewId: crew.id, invitationId: crew.bobInvitationId }),
    );
    expect(stolen.status).toBeGreaterThanOrEqual(400);
    expectNoDisclosure(await readJson(stolen));
    expect(truth(`select state from public.social_crew_invitations where id = '${crew.bobInvitationId}'`)).toBe("pending");

    const beforeAccepting = await defined(handlers.readCrew)(
      crewRequest(`/api/social/crews/${crew.id}`, { bearer: BEARER_BOB }),
      context({ crewId: crew.id }),
    );
    expect(beforeAccepting.status).toBeGreaterThanOrEqual(400);
    expectNoDisclosure(await readJson(beforeAccepting), [...CREW_SECRETS, CREW_CHAT_LINK]);
  });

  it("the target accepts, and acceptance is what opens the read", async () => {
    const accepted = await defined(handlers.decideInvitation)(
      crewRequest(`/api/social/crews/${crew.id}/invitations/${crew.bobInvitationId}`, {
        bearer: BEARER_BOB,
        method: "PATCH",
        body: { action: "accept" },
      }),
      context({ crewId: crew.id, invitationId: crew.bobInvitationId }),
    );
    expect(accepted.status, await accepted.clone().text()).toBe(200);

    const read = await defined(handlers.readCrew)(
      crewRequest(`/api/social/crews/${crew.id}`, { bearer: BEARER_BOB }),
      context({ crewId: crew.id }),
    );
    expect(read.status, await read.clone().text()).toBe(200);
    expect(await readJson(read)).toMatchObject({ chat: { url: CREW_CHAT_LINK, revision: 1 } });
    await assertCrewChatEdits(crewChatWrite, BEARER_ALICE, [BEARER_BOB, BEARER_CAROL, BEARER_DAVE]);

    crew.bobMemberId = truth(`select id from public.social_crew_members
      where crew_id = '${crew.id}' and social_account_id = '${BOB_ACCOUNT}'`);
  });

  it("a member is not an owner: he may not invite, remove or re-set the Crew", async () => {
    const before = truth(
      `select visibility from public.social_crews where id = '${crew.id}'`,
    );
    const invited = await defined(handlers.inviteToCrew)(
      crewRequest(`/api/social/crews/${crew.id}/invitations`, {
        bearer: BEARER_BOB,
        body: { targetProfileId: DAVE_PROFILE },
      }),
      context({ crewId: crew.id }),
    );
    expect(invited.status).toBeGreaterThanOrEqual(400);
    expect(
      truth(`select count(*) from public.social_crew_invitations where crew_id = '${crew.id}' and target_account_id = '${DAVE_ACCOUNT}'`),
    ).toBe("0");

    const changed = await defined(handlers.updateCrew)(
      crewRequest(`/api/social/crews/${crew.id}`, {
        bearer: BEARER_BOB,
        method: "PATCH",
        body: { visibility: "friends" },
      }),
      context({ crewId: crew.id }),
    );
    expect(changed.status).toBeGreaterThanOrEqual(400);
    expect(truth(`select visibility from public.social_crews where id = '${crew.id}'`)).toBe(before);
  });
});

describe("Social Crew: open crawl arrival", () => {
  it("writes only an active member's own seat", async () => {
    truth(`update public.social_crews set visibility='open' where id='${crew.id}';
      update public.plans set start_time=now() where id='${CREW_PLAN_ID}';`);
    const status = () => truth(`select status from public.plan_crew_members where plan_id='${CREW_PLAN_ID}' and social_account_id='${BOB_ACCOUNT}'`);
    const initialStatus = status();
    for (const bearer of [undefined, BEARER_DAVE, BEARER_CAROL]) {
      const denied = await defined(handlers.crewArrival)(
        crewRequest(`/api/social/crews/${crew.id}/arrival`, { bearer, body: { here: true } }),
        context({ crewId: crew.id }),
      );
      expect(denied.status).toBeGreaterThanOrEqual(400);
      expectNoDisclosure(await readJson(denied));
      expect(status()).toBe(initialStatus);
    }
    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await defined(handlers.crewArrival)(
        crewRequest(`/api/social/crews/${crew.id}/arrival`, { bearer: BEARER_BOB, body: { here: true } }),
        context({ crewId: crew.id }),
      );
      expect(response.status, await response.clone().text()).toBe(200);
      expect(status()).toBe("here");
      const body = await readJson<{ crewArrived: { guestsArrived: string }[] }>(response);
      expect(body.crewArrived.map((receipt) => receipt.guestsArrived)).toEqual(["1"]);
      expect(truth(`select status from public.plan_crew_members where id='${CREW_HOST_MEMBER_ID}'`)).toBe("in");
    }
    const undo = await defined(handlers.crewArrival)(
      crewRequest(`/api/social/crews/${crew.id}/arrival`, { bearer: BEARER_BOB, body: { here: false } }),
      context({ crewId: crew.id }),
    );
    expect(undo.status).toBe(422);
    expect(status()).toBe("here");
    truth(`update public.social_crews set visibility='private' where id='${crew.id}';`);
    const privateStatus = status();
    const denied = await defined(handlers.crewArrival)(
      crewRequest(`/api/social/crews/${crew.id}/arrival`, { bearer: BEARER_BOB, body: { here: true } }),
      context({ crewId: crew.id }),
    );
    expect(denied.status).toBe(404);
    expect(status()).toBe(privateStatus);
  });
});

describe("Social Crew: the removed member", () => {
  it("removal takes the read away in the same instant, and the removed member cannot put himself back", async () => {
    const removed = await defined(handlers.removeCrewMember)(
      crewRequest(`/api/social/crews/${crew.id}/members/${crew.bobMemberId}`, {
        bearer: BEARER_ALICE,
        method: "DELETE",
      }),
      context({ crewId: crew.id, memberId: crew.bobMemberId }),
    );
    expect(removed.status, await removed.clone().text()).toBe(200);
    expect(
      truth(`select state from public.social_crew_members where id = '${crew.bobMemberId}'`),
    ).toBe("removed");

    truth(`update public.social_crews set visibility='open' where id='${crew.id}';`);
    const statusBeforeArrival = truth(`select status from public.plan_crew_members where plan_id='${CREW_PLAN_ID}' and social_account_id='${BOB_ACCOUNT}'`);
    const arrival = await defined(handlers.crewArrival)(
      crewRequest(`/api/social/crews/${crew.id}/arrival`, { bearer: BEARER_BOB, body: { here: true } }),
      context({ crewId: crew.id }),
    );
    expect(arrival.status).toBe(404);
    expectNoDisclosure(await readJson(arrival));
    expect(truth(`select status from public.plan_crew_members where plan_id='${CREW_PLAN_ID}' and social_account_id='${BOB_ACCOUNT}'`)).toBe(statusBeforeArrival);
    truth(`update public.social_crews set visibility='private' where id='${crew.id}';`);

    const read = await defined(handlers.readCrew)(
      crewRequest(`/api/social/crews/${crew.id}`, { bearer: BEARER_BOB }),
      context({ crewId: crew.id }),
    );
    expect(read.status).toBeGreaterThanOrEqual(400);
    expectNoDisclosure(await readJson(read), [...CREW_SECRETS, CREW_CHAT_LINK]);

    expect((await crewChatWrite(BEARER_ALICE, null, 1)).status).toBe(200);
    expect(truth(`select chat_link is null from public.social_crews where id = '${crew.id}'`)).toBe("true");

    const replayed = await defined(handlers.decideInvitation)(
      crewRequest(`/api/social/crews/${crew.id}/invitations/${crew.bobInvitationId}`, {
        bearer: BEARER_BOB,
        method: "PATCH",
        body: { action: "accept" },
      }),
      context({ crewId: crew.id, invitationId: crew.bobInvitationId }),
    );
    expect(replayed.status).toBeGreaterThanOrEqual(400);
    expect(
      truth(`select state from public.social_crew_members where id = '${crew.bobMemberId}'`),
    ).toBe("removed");
  });
});

describe("Social Crew: at the table", () => {
  it("keeps occurrence cancellation service-only and its audit read-only for operators", () => {
    const table = "public.social_crew_occurrence_cancellations";
    const signature = "public.cancel_social_crew_occurrence_admin(uuid,uuid,bigint,text,text)";
    const call = `select public.cancel_social_crew_occurrence_admin('${ALICE_PROFILE}','${CREW_PLAN_ID}',1,'ready','Safety review')`;
    const before = truth(`select count(*) from ${table}`);
    for (const role of ["anon", "authenticated"] as const) {
      for (const sub of role === "anon" ? [null] : [ALICE, BOB, CAROL, DAVE]) {
        for (const statement of [`select count(*) from ${table}`, call]) {
          const result = requireSession().sql(statement, { asRole: role, sub });
          expect(result.ok).toBe(false);
          expect(result.err).toMatch(/permission denied/i);
        }
      }
    }
    expect(truth(`select has_function_privilege('service_role','${signature}','EXECUTE')`)).toBe("true");
    expect(requireSession().sql(`select count(*) from ${table}`, { asRole: "service_role" }).out).toBe(before);
    for (const statement of [
      `insert into ${table} default values`,
      `update ${table} set reason='Overwritten'`,
      `delete from ${table}`,
    ]) {
      const result = requireSession().sql(statement, { asRole: "service_role" });
      expect(result.ok).toBe(false);
      expect(result.err).toMatch(/permission denied/i);
    }
    expect(truth(`select count(*) from ${table}`)).toBe(before);
  });

  it("no browser role may read a Crew row or call the Crew entry points, whoever they are", () => {
    for (const table of [
      "social_crews",
      "social_crew_members",
      "social_crew_invitations",
      "social_crew_join_requests",
      "private_social_crew_write_receipts",
      "private_social_accounts",
      "social_crew_block_cases",
    ]) {
      expect(visibleRows("anon", null, `select count(*) from public.${table}`)).toBe(0);
      for (const sub of [ALICE, BOB, CAROL, DAVE]) {
        expect(visibleRows("authenticated", sub, `select count(*) from public.${table}`)).toBe(0);
      }
    }

    for (const call of [
      `select public.read_social_crew_snapshot('${BOB_ACCOUNT}'::uuid, '${BOB_PROFILE}'::uuid, '${crew.id}'::uuid)`,
      `select public.read_social_crew_chat_link('${BOB_ACCOUNT}', '${BOB_PROFILE}', '${crew.id}')`,
      `select public.set_social_crew_chat_link('${ALICE_ACCOUNT}', '${ALICE_PROFILE}', '${crew.id}', null, 0)`,
      `select public.read_social_crew_meeting_note('${BOB_ACCOUNT}', '${BOB_PROFILE}', '${crew.id}')`,
      `select public.set_social_crew_meeting_note('${ALICE_ACCOUNT}', '${ALICE_PROFILE}', '${crew.id}', null, 0)`,
      `select public.remove_social_crew_member_atomic('${BOB_ACCOUNT}'::uuid, '${crew.id}'::uuid, '${crew.bobMemberId}'::uuid, 'pm-matrix-key-000000', repeat('a', 64))`,
      `select public.social_relationship_between_profiles('${ALICE_PROFILE}'::uuid, '${BOB_PROFILE}'::uuid)`,
      `select public.read_social_crew_block_cases_admin('${UNKNOWN_ID}'::uuid, 1)`,
      `select public.decide_social_crew_block_case_admin('${UNKNOWN_ID}'::uuid, '${UNKNOWN_ID}'::uuid, array[]::uuid[], 'kept', null, 'pm-matrix reason')`,
      `select public.purge_expired_social_crew_block_cases(1)`,
    ]) {
      for (const [role, sub] of [["anon", null], ["authenticated", BOB]] as const) {
        const attempted = attemptAsRole(role, sub, call);
        expect(attempted.ok, call).toBe(false);
        expect(attempted.err).toMatch(/permission denied/i);
      }
    }
  });
});
describe("private conversation: read", () => {
  it("anonymous is refused the thread and told nothing about it", async () => {
    const response = await defined(handlers.readThread)(
      request(`/api/messages/${CONVERSATION_ID}?handle=alicepm`),
      context({ id: CONVERSATION_ID }),
    );
    expect(response.status).toBe(401);
    expectNoDisclosure(await readJson(response));
  });

  it("both participants read the thread, and neither outsider does", async () => {
    for (const [bearer, handle] of [
      [BEARER_ALICE, "alicepm"],
      [BEARER_BOB, "bobpm"],
    ] as const) {
      const response = await defined(handlers.readThread)(
        request(`/api/messages/${CONVERSATION_ID}?handle=${handle}`, { bearer }),
        context({ id: CONVERSATION_ID }),
      );
      expect(response.status, await response.clone().text()).toBe(200);
      const body = await readJson<{ messages?: { body?: string }[] }>(response);
      expect(body.messages?.map((message) => message.body)).toEqual([
        "Alice private line",
        "Bob private line",
      ]);
    }

    // Dave and Carol are signed in, hold their own handles, and are not in
    // this conversation. Asking under their OWN handle answers an empty thread
    // rather than somebody else's, and asking under a participant's handle is
    // refused by the ownership gate.
    for (const [bearer, handle] of [
      [BEARER_DAVE, "davepm"],
      [BEARER_CAROL, "carolpm"],
    ] as const) {
      const own = await defined(handlers.readThread)(
        request(`/api/messages/${CONVERSATION_ID}?handle=${handle}`, { bearer }),
        context({ id: CONVERSATION_ID }),
      );
      expectNoDisclosure(await readJson(own.clone()));
      if (own.status === 200) {
        const body = await readJson<{ messages?: unknown[] }>(own);
        expect(body.messages ?? []).toEqual([]);
      }

      const impersonated = await defined(handlers.readThread)(
        request(`/api/messages/${CONVERSATION_ID}?handle=alicepm`, { bearer }),
        context({ id: CONVERSATION_ID }),
      );
      expect(impersonated.status).toBeGreaterThanOrEqual(400);
      expectNoDisclosure(await readJson(impersonated));
    }
  });

  it("a conversation id that names nothing reveals nothing to a participant either", async () => {
    const response = await defined(handlers.readThread)(
      request(`/api/messages/${UNKNOWN_ID}?handle=alicepm`, { bearer: BEARER_ALICE }),
      context({ id: UNKNOWN_ID }),
    );
    expectNoDisclosure(await readJson(response.clone()));
    if (response.status === 200) {
      const body = await readJson<{ messages?: unknown[] }>(response);
      expect(body.messages ?? []).toEqual([]);
    }
  });

  it("naming somebody else's handle does not ask for their inbox: the LINKED handle wins", async () => {
    // `resolveMessageHandle` prefers the handle the caller's account owns and
    // only ever falls back to the asserted one for a caller with no linked
    // profile. So Dave naming Alice is not a refusal, it is Dave's own inbox,
    // and the cell that matters is that Alice's conversation is not in it.
    const foreign = await defined(handlers.inbox)(
      request("/api/messages?handle=alicepm", { bearer: BEARER_DAVE }),
      context({}),
    );
    expect(foreign.status).toBe(200);
    const body = await readJson<{ conversations?: { id?: string }[] }>(foreign);
    expect(body.conversations?.some((row) => row.id === CONVERSATION_ID)).not.toBe(true);
    expectNoDisclosure(body);

    // An anonymous caller asserting a CLAIMED handle is refused outright,
    // because the handle belongs to an account and no bearer names it.
    const anonymous = await defined(handlers.inbox)(
      request("/api/messages?handle=alicepm"),
      context({}),
    );
    expect(anonymous.status).toBeGreaterThanOrEqual(400);
    expectNoDisclosure(await readJson(anonymous));
  });
});

describe("private conversation: write", () => {
  it("an outsider cannot send into a thread, and the thread does not grow", async () => {
    const before = truth(
      `select count(*) from public.messages where conversation_id = '${CONVERSATION_ID}'`,
    );
    for (const bearer of [undefined, BEARER_DAVE, BEARER_CAROL]) {
      const response = await defined(handlers.writeThread)(
        request(`/api/messages/${CONVERSATION_ID}`, {
          bearer,
          body: { action: "send", handle: "alicepm", body: "written by an outsider" },
        }),
        context({ id: CONVERSATION_ID }),
      );
      expect(response.status).toBeGreaterThanOrEqual(400);
    }
    expect(
      truth(`select count(*) from public.messages where conversation_id = '${CONVERSATION_ID}'`),
    ).toBe(before);
    expect(
      truth(`select count(*) from public.messages where body = 'written by an outsider'`),
    ).toBe("0");
  });

  it("at the table: the second line is PARTICIPANT-scoped, not deny-all, and it is read-only", () => {
    // Migration 0019 created both tables RLS-on with no policy and said so in
    // its own comment; 0066 then granted SELECT to `authenticated` behind two
    // participant policies. That comment is now the older half of the story, so
    // the cell asserts the LIVE rule: a participant reads their own thread, an
    // outsider reads nothing, anonymous reads nothing.
    for (const table of ["conversations", "messages"]) {
      expect(visibleRows("anon", null, `select count(*) from public.${table}`)).toBe(0);
      for (const outsider of [CAROL, DAVE]) {
        expect(
          visibleRows("authenticated", outsider, `select count(*) from public.${table}`),
        ).toBe(0);
      }
    }
    for (const participant of [ALICE, BOB]) {
      expect(
        visibleRows(
          "authenticated",
          participant,
          `select count(*) from public.conversations where id = '${CONVERSATION_ID}'`,
        ),
      ).toBe(1);
      expect(
        visibleRows(
          "authenticated",
          participant,
          `select count(*) from public.messages where conversation_id = '${CONVERSATION_ID}'`,
        ),
      ).toBe(2);
      // 0257: the thread reads, but never who reported a message in it.
      const reporter = attemptAsRole(
        "authenticated",
        participant,
        `select flagged_by from public.messages where conversation_id = '${CONVERSATION_ID}'`,
      );
      expect(reporter.ok).toBe(false);
      expect(reporter.err).toMatch(/permission denied/);
    }

    // SELECT is the whole grant. A participant may not write one either, so the
    // route stays the only way a message is ever made.
    const written = attemptAsRole(
      "authenticated",
      ALICE,
      `insert into public.messages (conversation_id, sender_handle, body)
         values ('${CONVERSATION_ID}', 'alicepm', 'written at the table')`,
    );
    expect(written.ok).toBe(false);
    expect(
      truth(`select count(*) from public.messages where body = 'written at the table'`),
    ).toBe("0");
  });
});

describe("private conversation: taking words back", () => {
  it("only the sender unsends, and nobody else moves a word", async () => {
    const before = truth(
      `select body || '|' || coalesce(unsent_at::text, '') from public.messages where id = '${ALICE_MESSAGE}'`,
    );
    for (const [bearer, handle] of [
      [undefined, "alicepm"],
      [BEARER_BOB, "bobpm"],
      [BEARER_DAVE, "davepm"],
      [BEARER_CAROL, "alicepm"],
    ] as const) {
      const response = await defined(handlers.writeThread)(
        request(`/api/messages/${CONVERSATION_ID}`, {
          bearer,
          body: { action: "unsend", handle, messageId: ALICE_MESSAGE },
        }),
        context({ id: CONVERSATION_ID }),
      );
      expect(response.status, `${handle}`).toBeGreaterThanOrEqual(400);
      expectNoDisclosure(await readJson(response));
    }
    expect(
      truth(
        `select body || '|' || coalesce(unsent_at::text, '') from public.messages where id = '${ALICE_MESSAGE}'`,
      ),
    ).toBe(before);
  });

  it("only a participant deletes a chat, and an outsider writes no mark", async () => {
    for (const [bearer, handle] of [
      [undefined, "alicepm"],
      [BEARER_DAVE, "davepm"],
      [BEARER_CAROL, "alicepm"],
    ] as const) {
      const response = await defined(handlers.writeThread)(
        request(`/api/messages/${CONVERSATION_ID}`, {
          bearer,
          body: { action: "delete", handle },
        }),
        context({ id: CONVERSATION_ID }),
      );
      expect(response.status, `${handle}`).toBeGreaterThanOrEqual(400);
    }
    expect(truth("select count(*) from public.conversation_deletions")).toBe("0");
  });

  it("at the table: browser roles cannot access chat delete marks or online status", () => {
    expect(visibleRows("anon", null, "select count(*) from public.conversation_deletions")).toBe(0);
    for (const sub of [ALICE, BOB, CAROL, DAVE]) {
      const read = attemptAsRole(
        "authenticated",
        sub,
        "select count(*) from public.conversation_deletions",
      );
      expect(read.ok).toBe(false);
      expect(read.err).toMatch(/permission denied/i);
    }
    const written = attemptAsRole("authenticated", ALICE, `insert into public.conversation_deletions (conversation_id, handle) values ('${CONVERSATION_ID}', 'alicepm')`);
    expect(written.ok).toBe(false);
    expect(truth("select count(*) from public.conversation_deletions")).toBe("0");
    assertOnlineTablePrivacy(attemptAsRole, ALICE, BOB);
  });
});

describe("message attachment: the photo's own door", () => {
  it("the object key never reaches an outsider, whatever they assert", async () => {
    // The bucket in front of this cluster holds no bytes, so a participant's
    // own read answers the same `Photo not found.` an outsider gets. What the
    // cell proves is that no refusal ever names the object, and that the row
    // below is what the participant gate reads.
    for (const [bearer, handle] of [
      [undefined, "alicepm"],
      [BEARER_DAVE, "davepm"],
      [BEARER_CAROL, "carolpm"],
      [BEARER_BOB, "bobpm"],
    ] as const) {
      const response = await defined(handlers.messagePhoto)(
        request(`/api/messages/${CONVERSATION_ID}/photo/${ALICE_MESSAGE}?handle=${handle}`, { bearer }),
        context({ id: CONVERSATION_ID, messageId: ALICE_MESSAGE }),
      );
      expect(response.status).toBeGreaterThanOrEqual(400);
      expectNoDisclosure(await readJson(response), [...CREW_SECRETS, MESSAGE_PHOTO_OBJECT]);
    }
  });

  it("a reported message loses its attachment, so the storage link stops answering its own participant", async () => {
    const reported = await defined(handlers.writeThread)(
      request(`/api/messages/${CONVERSATION_ID}`, {
        bearer: BEARER_BOB,
        body: { action: "report", handle: "bobpm", messageId: ALICE_MESSAGE },
      }),
      context({ id: CONVERSATION_ID }),
    );
    expect(reported.status, await reported.clone().text()).toBe(200);
    expect(
      truth(`select flagged_at is not null from public.messages where id = '${ALICE_MESSAGE}'`),
    ).toBe("true");

    // The row keeps its object key, because reporting is not deletion. What
    // stops is the READ: one projection drops the attachment, so the thread and
    // the serving door lose it in the same instant.
    expect(
      truth(`select attachment_object_key from public.messages where id = '${ALICE_MESSAGE}'`),
    ).toBe(MESSAGE_PHOTO_OBJECT);

    const thread = await defined(handlers.readThread)(
      request(`/api/messages/${CONVERSATION_ID}?handle=bobpm`, { bearer: BEARER_BOB }),
      context({ id: CONVERSATION_ID }),
    );
    expect(thread.status).toBe(200);
    const body = await readJson<{ messages?: { id?: string; attachment?: unknown }[] }>(thread);
    const flagged = body.messages?.find((message) => message.id === ALICE_MESSAGE);
    expect(flagged?.attachment ?? null).toBeNull();
  });
});

describe("saves: two lanes, two promises", () => {
  it("a Wanted is the owner's alone at the read and at the write", async () => {
    const seeded = await defined(handlers.writeWanted)(
      request("/api/wanted", {
        bearer: BEARER_ALICE,
        body: { venueId: PRICE_VENUE, venueName: "Venue Two", note: "Alice wants this" },
      }),
      context({}),
    );
    expect(seeded.status, await seeded.clone().text()).toBe(201);

    const owner = await readJson<{ wanteds?: { note?: string }[] }>(
      await defined(handlers.listWanted)(request("/api/wanted", { bearer: BEARER_ALICE }), context({})),
    );
    expect(owner.wanteds?.some((wanted) => wanted.note === "Alice wants this")).toBe(true);

    // Anonymous is refused; every other signed-in account reads its OWN empty
    // list and never Alice's line.
    const anonymous = await defined(handlers.listWanted)(request("/api/wanted"), context({}));
    expect(anonymous.status).toBe(401);
    for (const bearer of [BEARER_BOB, BEARER_CAROL, BEARER_DAVE]) {
      const response = await defined(handlers.listWanted)(request("/api/wanted", { bearer }), context({}));
      expectNoDisclosure(await readJson(response), ["Alice wants this"]);
    }
  });

  it("a Diary entry is the owner's alone at the read, the write and the table", async () => {
    const seeded = await defined(handlers.writeDiary)(
      request("/api/diary", {
        bearer: BEARER_ALICE,
        body: { venueId: PRICE_VENUE, visitedOn: "2026-09-01", rating: 4.5, review: "Alice diary line" },
      }),
      context({}),
    );
    expect(seeded.status, await seeded.clone().text()).toBe(201);
    expect(
      Number(truth(`select count(*) from public.diary_entries where owner_user_id = '${ALICE}'`)),
    ).toBe(1);

    const owner = await readJson<{ entries?: { review?: string }[] }>(
      await defined(handlers.listDiary)(request("/api/diary", { bearer: BEARER_ALICE }), context({})),
    );
    expect(owner.entries?.some((entry) => entry.review === "Alice diary line")).toBe(true);

    // The body names no owner: a second account that posts the same pub and day
    // writes its OWN row, never Alice's, and cannot read hers.
    const bobWrite = await defined(handlers.writeDiary)(
      request("/api/diary", {
        bearer: BEARER_BOB,
        body: { venueId: PRICE_VENUE, visitedOn: "2026-09-01", ownerUserId: ALICE, owner_user_id: ALICE, review: "Bob diary line" },
      }),
      context({}),
    );
    expect(bobWrite.status, await bobWrite.clone().text()).toBe(201);
    expect(
      Number(truth(`select count(*) from public.diary_entries where owner_user_id = '${ALICE}'`)),
    ).toBe(1);

    const anonymous = await defined(handlers.listDiary)(request("/api/diary"), context({}));
    expect(anonymous.status).toBe(401);
    for (const bearer of [BEARER_CAROL, BEARER_DAVE]) {
      const response = await defined(handlers.listDiary)(request("/api/diary", { bearer }), context({}));
      expectNoDisclosure(await readJson(response), ["Alice diary line", "Bob diary line"]);
    }
    const bobRead = await readJson(
      await defined(handlers.listDiary)(request("/api/diary", { bearer: BEARER_BOB }), context({})),
    );
    expectNoDisclosure(bobRead, ["Alice diary line"]);
  });

  it("a pub a drinker adds is theirs alone at the read and the write, and no browser role reaches the table", async () => {
    const pub = { name: "Matrix Proof Arms", address: "1 Proof Street, London", postcode: "SE1 9AA", confirmNew: true };
    const seeded = await defined(handlers.writeVenueSubmission)(
      request("/api/venue-submissions", {
        bearer: BEARER_ALICE,
        body: { ...pub, note: "Alice submission line", prices: [{ drinkCategory: "beer", priceGbp: 5.2 }] },
      }),
      context({}),
    );
    expect(seeded.status, await seeded.clone().text()).toBe(201);
    expect(
      Number(truth(`select count(*) from public.venue_submissions where owner_user_id = '${ALICE}'`)),
    ).toBe(1);

    const owner = await readJson<{ submissions?: { name?: string; priceCount?: number }[] }>(
      await defined(handlers.listVenueSubmissions)(request("/api/venue-submissions", { bearer: BEARER_ALICE }), context({})),
    );
    expect(owner.submissions?.some((row) => row.name === "Matrix Proof Arms" && row.priceCount === 1)).toBe(true);

    // The body names no owner: Bob naming Alice writes Bob's own row.
    const bobWrite = await defined(handlers.writeVenueSubmission)(
      request("/api/venue-submissions", {
        bearer: BEARER_BOB,
        body: { ...pub, name: "Bob Proof Tavern", ownerUserId: ALICE, owner_user_id: ALICE, note: "Bob submission line" },
      }),
      context({}),
    );
    expect(bobWrite.status, await bobWrite.clone().text()).toBe(201);
    expect(
      Number(truth(`select count(*) from public.venue_submissions where owner_user_id = '${ALICE}'`)),
    ).toBe(1);

    const anonymous = await defined(handlers.writeVenueSubmission)(
      request("/api/venue-submissions", { body: { ...pub, name: "Anon Proof Inn" } }),
      context({}),
    );
    expect(anonymous.status).toBe(401);
    expect((await defined(handlers.listVenueSubmissions)(request("/api/venue-submissions"), context({}))).status).toBe(401);
    for (const bearer of [BEARER_BOB, BEARER_CAROL, BEARER_DAVE]) {
      const response = await defined(handlers.listVenueSubmissions)(request("/api/venue-submissions", { bearer }), context({}));
      expectNoDisclosure(await readJson(response), ["Matrix Proof Arms"]);
    }

    for (const table of ["venue_submissions", "venue_submission_files"]) {
      expect(visibleRows("anon", null, `select count(*) from public.${table}`)).toBe(0);
      for (const sub of [ALICE, BOB]) {
        expect(visibleRows("authenticated", sub, `select count(*) from public.${table}`)).toBe(0);
        const write = attemptAsRole("authenticated", sub, `delete from public.${table}`);
        expect(write.ok).toBe(false);
        expect(write.err).toMatch(/permission denied/i);
      }
    }
  });

  it("a \"That's wrong\" note is owned by the session, read only by staff, and no browser role reaches the table", async () => {
    const seeded = await defined(handlers.writeVenueCorrection)(
      request("/api/venue-corrections", {
        bearer: BEARER_ALICE,
        body: { venueId: PRICE_VENUE, kind: "closed", note: "Alice correction line", ownerUserId: BOB },
      }),
      context({}),
    );
    expect(seeded.status, await seeded.clone().text()).toBe(201);
    expect(
      Number(truth(`select count(*) from public.venue_corrections where owner_user_id = '${ALICE}'`)),
    ).toBe(1);
    expect(
      Number(truth(`select count(*) from public.venue_corrections where owner_user_id = '${BOB}'`)),
    ).toBe(0);

    const anonymous = await defined(handlers.writeVenueCorrection)(
      request("/api/venue-corrections", { body: { venueId: PRICE_VENUE, kind: "hours" } }),
      context({}),
    );
    expect(anonymous.status).toBe(401);
    expect(Number(truth("select count(*) from public.venue_corrections"))).toBe(1);

    // The queue answers staff alone, and it never names the reporter.
    for (const bearer of [undefined, BEARER_ALICE, BEARER_BOB, BEARER_CAROL, BEARER_DAVE]) {
      const refused = await defined(handlers.listVenueCorrections)(
        request("/api/admin/venue-corrections", bearer ? { bearer } : {}),
        context({}),
      );
      expect(refused.status).toBe(403);
      expectNoDisclosure(await readJson(refused), ["Alice correction line"]);
    }
    const staff = await defined(handlers.listVenueCorrections)(
      request("/api/admin/venue-corrections", { headers: { "x-admin-token": MODERATOR_TOKEN } }),
      context({}),
    );
    expect(staff.status).toBe(200);
    const staffBody = await readJson<{ corrections?: { id: string; note: string }[] }>(staff);
    expect(staffBody.corrections?.map((row) => row.note)).toEqual(["Alice correction line"]);
    expect(JSON.stringify(staffBody)).not.toContain(ALICE);
    const id = defined(staffBody.corrections?.[0]).id;

    // Owning the note is not a moderator credential, and the refusal moves nothing.
    const ownerVerdict = await defined(handlers.decideVenueCorrection)(
      request("/api/admin/venue-corrections", { bearer: BEARER_ALICE, method: "PATCH", body: { id, status: "dismissed" } }),
      context({}),
    );
    expect(ownerVerdict.status).toBe(403);
    expect(truth(`select status from public.venue_corrections where id = '${id}'`)).toBe("open");
    const staffVerdict = await defined(handlers.decideVenueCorrection)(
      request("/api/admin/venue-corrections", {
        method: "PATCH",
        headers: { "x-admin-token": MODERATOR_TOKEN },
        body: { id, status: "resolved" },
      }),
      context({}),
    );
    expect(staffVerdict.status).toBe(200);
    expect(truth(`select status from public.venue_corrections where id = '${id}'`)).toBe("resolved");

    expect(visibleRows("anon", null, "select count(*) from public.venue_corrections")).toBe(0);
    for (const sub of [ALICE, BOB]) {
      expect(visibleRows("authenticated", sub, "select count(*) from public.venue_corrections")).toBe(0);
      const write = attemptAsRole("authenticated", sub, "delete from public.venue_corrections");
      expect(write.ok).toBe(false);
      expect(write.err).toMatch(/permission denied/i);
    }
  });

  it("no browser role reaches the regular night tables", () => {
    const reportId = "e2000000-0000-4000-8000-000000000200";
    truth(`
      insert into public.regular_night_reports (id, venue_id, kind, weekday, start_time, note, photo_key, reporter_user_id)
      values ('${reportId}', '${PRICE_VENUE}', 'quiz', 2, '20:00', 'Alice regular night line',
        'regular-night-boards/${ALICE}/${reportId}.jpg', '${ALICE}')
      returning id
    `);

    for (const table of ["regular_night_reports", "regular_night_report_still_on"]) {
      expect(visibleRows("anon", null, `select count(*) from public.${table}`)).toBe(0);
      for (const sub of [ALICE, BOB]) {
        expect(visibleRows("authenticated", sub, `select count(*) from public.${table}`)).toBe(0);
        const write = attemptAsRole("authenticated", sub, `delete from public.${table}`);
        expect(write.ok).toBe(false);
        expect(write.err).toMatch(/permission denied/i);
      }
    }
  });

  it("a kitchen report is written from the session, confirmed once by another account, never by its reporter, and no browser role reaches the table", async () => {
    const anonymous = await defined(handlers.writeKitchenReport)(
      request("/api/kitchen-reports", { body: { venueId: PRICE_VENUE, state: "open" } }),
      context({}),
    );
    expect(anonymous.status).toBe(401);
    expect(Number(truth("select count(*) from public.kitchen_reports"))).toBe(0);

    // The body cannot name the reporter: the session does.
    const alice = await defined(handlers.writeKitchenReport)(
      request("/api/kitchen-reports", {
        bearer: BEARER_ALICE,
        body: { venueId: PRICE_VENUE, state: "open", reporterUserId: BOB },
      }),
      context({}),
    );
    expect(alice.status, await alice.clone().text()).toBe(200);
    expect(truth(`select reporter_user_id from public.kitchen_reports where venue_id = '${PRICE_VENUE}'`)).toBe(ALICE);

    const offList = await defined(handlers.writeKitchenReport)(
      request("/api/kitchen-reports", { bearer: BEARER_BOB, body: { venueId: PRICE_VENUE, state: "shut" } }),
      context({}),
    );
    expect(offList.status).toBe(400);

    // The public read prints the handle and never the account.
    const read = await defined(handlers.readKitchenReport)(
      request(`/api/kitchen-reports?venueId=${PRICE_VENUE}`),
      context({}),
    );
    expect(read.status).toBe(200);
    const readBody = JSON.stringify(await readJson(read));
    expect(readBody).toContain("alicepm");
    expect(readBody).not.toContain(ALICE);

    const own = await defined(handlers.writeKitchenReport)(
      request("/api/kitchen-reports", { bearer: BEARER_ALICE, body: { venueId: PRICE_VENUE, state: "open" } }),
      context({}),
    );
    expect(own.status).toBe(409);
    expect(truth("select confirmed_at is null from public.kitchen_reports")).toBe("true");

    const bob = await defined(handlers.writeKitchenReport)(
      request("/api/kitchen-reports", { bearer: BEARER_BOB, body: { venueId: PRICE_VENUE, state: "open" } }),
      context({}),
    );
    expect(bob.status, await bob.clone().text()).toBe(200);
    expect(truth(`select confirmed_by from public.kitchen_reports`)).toBe(BOB);

    const carol = await defined(handlers.writeKitchenReport)(
      request("/api/kitchen-reports", { bearer: BEARER_CAROL, body: { venueId: PRICE_VENUE, state: "open" } }),
      context({}),
    );
    expect(carol.status).toBe(409);
    expect(truth(`select confirmed_by from public.kitchen_reports`)).toBe(BOB);
    expect(Number(truth("select count(*) from public.kitchen_reports"))).toBe(1);

    // The table refuses a reporter confirming their own row, whoever writes it.
    const selfConfirm = requireSession().sql(
      "update public.kitchen_reports set confirmed_by = reporter_user_id, confirmed_at = now()",
    );
    expect(selfConfirm.ok).toBe(false);

    expect(visibleRows("anon", null, "select count(*) from public.kitchen_reports")).toBe(0);
    for (const sub of [ALICE, BOB]) {
      expect(visibleRows("authenticated", sub, "select count(*) from public.kitchen_reports")).toBe(0);
      const write = attemptAsRole("authenticated", sub, "delete from public.kitchen_reports");
      expect(write.ok).toBe(false);
      expect(write.err).toMatch(/permission denied/i);
    }
  });

  it("a saved-pub list is PUBLIC to read and gated to write, and the write gate holds", async () => {
    const saved = await defined(handlers.writeSavedPub)(
      request("/api/saved-pubs", {
        bearer: BEARER_ALICE,
        body: { handle: "alicepm", venueId: PRICE_VENUE, listType: "favourites" },
      }),
      context({}),
    );
    expect(saved.status, await saved.clone().text()).toBeLessThan(400);
    const savedCount = truth(
      `select count(*) from public.saved_pubs where profile_id = '${ALICE_PROFILE}'`,
    );
    expect(Number(savedCount)).toBeGreaterThan(0);

    const saveSecondPub = (handle: string, bearer?: string) => defined(handlers.writeSavedPub)(
      request("/api/saved-pubs", {
        bearer,
        body: { handle, venueId: SECOND_PRICE_VENUE, listType: "favourites" },
      }),
      context({}),
    );
    const secondPubCount = (profile: string) => truth(
      `select count(*) from public.saved_pubs where profile_id = '${profile}' and venue_id = '${SECOND_PRICE_VENUE}'`,
    );
    expect((await saveSecondPub("alicepm")).status).toBe(403);

    // A tap made before an account switch must not save to either profile.
    for (const [bearer, profile, handle] of [
      [BEARER_BOB, BOB_PROFILE, "bobpm"],
      [BEARER_DAVE, DAVE_PROFILE, "davepm"],
    ] as const) {
      const stale = await saveSecondPub("alicepm", bearer);
      expect(stale.status, await stale.clone().text()).toBe(409);
      expect(secondPubCount(ALICE_PROFILE)).toBe("0");
      expect(secondPubCount(profile)).toBe("0");

      const own = await saveSecondPub(handle, bearer);
      expect(own.status, await own.clone().text()).toBe(200);
      expect(secondPubCount(profile)).toBe("1");
    }
    expect(
      truth(`select count(*) from public.saved_pubs where profile_id = '${ALICE_PROFILE}'`),
    ).toBe(savedCount);

    // The READ is deliberately public: a saved list is printed on a public
    // profile. This cell records that as a decision rather than leaving it to
    // be discovered.
    const stranger = await defined(handlers.listSavedPubs)(
      request("/api/saved-pubs?handle=alicepm", { bearer: BEARER_DAVE }),
      context({}),
    );
    expect(stranger.status).toBe(200);
  });

  it("at the table: a save answers its owner alone, and every browser write is refused at the grant", () => {
    expect(visibleRows("anon", null, "select count(*) from public.saved_pubs")).toBe(0);
    expect(
      visibleRows(
        "authenticated",
        ALICE,
        `select count(*) from public.saved_pubs where profile_id = '${ALICE_PROFILE}'`,
      ),
    ).toBe(Number(truth(`select count(*) from public.saved_pubs where profile_id = '${ALICE_PROFILE}'`)));
    expect(
      visibleRows(
        "authenticated",
        DAVE,
        `select count(*) from public.saved_pubs where profile_id = '${ALICE_PROFILE}'`,
      ),
    ).toBe(0);

    // 0172 took every browser write grant, so the owner's own update is
    // refused at the grant as well as a stranger's, and nothing MOVED.
    for (const sub of [DAVE, ALICE]) {
      const attempted = attemptAsRole(
        "authenticated",
        sub,
        `update public.saved_pubs set note = 'moved at the table' where profile_id = '${ALICE_PROFILE}'`,
      );
      expect(attempted.ok, attempted.err).toBe(false);
      expect(attempted.err).toMatch(/permission denied/i);
    }
    expect(
      truth(`select count(*) from public.saved_pubs where note = 'moved at the table'`),
    ).toBe("0");
  });
});

describe("push alert preferences", () => {
  const doors = { request, truth, attemptAsRole };
  const alice = { id: ALICE, bearer: BEARER_ALICE, sessionBearer: ACTORS.SESSION_BEARER_ALICE };
  const dave = { id: DAVE, bearer: BEARER_DAVE, sessionBearer: ACTORS.SESSION_BEARER_DAVE };
  it("keeps price alert preferences private at the route and table", () => assertPriceAlertPreferencesPrivate(doors, alice, dave));
  it("keeps the Plan alert opt-out to its own account at the route", () => assertPlanAlertSettingsPrivate(doors, alice, dave));
});

describe("nearby Been proof", () => {
  it("binds a nearby check-in to the bearer and refuses browser access to proof", async () => {
    const { resolveVenue } = await import("@/lib/venueIndex");
    const venue = (await resolveVenue(PRICE_VENUE))!;
    const body = { action: "nearbyCheckIn", handle: "bobpm", userId: BOB, venueId: PRICE_VENUE,
      location: { lat: venue.lat, lng: venue.lng, accuracy: 10, timestamp: Date.now() } };
    const anonymous = await defined(handlers.writeSavedPub)(request("/api/saved-pubs", { body }), context({}));
    expect(anonymous.status).toBeGreaterThanOrEqual(400);
    const checked = await defined(handlers.writeSavedPub)(request("/api/saved-pubs", { bearer: BEARER_ALICE, body }), context({}));
    expect(checked.status, await checked.clone().text()).toBe(200);
    expect(truth(`select count(*) from public.nearby_visits where user_id = '${ALICE}' and venue_id = '${PRICE_VENUE}'`)).toBe("1");
    expect(truth(`select count(*) from public.nearby_visits where user_id = '${BOB}'`)).toBe("0");
    for (const [role, sub] of [["anon", null], ["authenticated", ALICE], ["authenticated", BOB]] as const) {
      for (const sql of [
        "select * from public.nearby_visits",
        `insert into public.nearby_visits(user_id, venue_id) values ('${BOB}', 'forged')`,
        "update public.nearby_visits set venue_id = 'forged'",
        "delete from public.nearby_visits",
      ]) {
        expect(attemptAsRole(role, sub, sql).ok).toBe(false);
      }
    }
    expect(truth("select count(*) from public.nearby_visits where venue_id = 'forged'")).toBe("0");
  });
});

describe("imported Planned Night drafts", () => {
  it("saves only matched IDs and credit, and admits only the owner at both doors", async () => {
    const route = await import("@/app/api/pub-list-import/route");
    const imported = await route.POST(request("/api/pub-list-import", { method: "POST", bearer: BEARER_ALICE,
      body: { text: "The Harp\nThe Blackfriar", sourceUrl: "https://www.tiktok.com/@pubmate/video/123" } }));
    expect(imported.status, await imported.clone().text()).toBe(200);
    const matched = await imported.json();
    const ids = matched.items.flatMap((item: { state: string; venue?: { id: string } }) =>
      item.state === "matched" && item.venue ? [item.venue.id] : []);
    expect(ids.length).toBeGreaterThan(0);
    const saved = await route.POST(request("/api/pub-list-import", { method: "POST", bearer: BEARER_ALICE,
      body: { action: "save", importId: matched.importId, venueIds: ids, sourceUrl: matched.source.url } }));
    expect(saved.status, await saved.clone().text()).toBe(200);
    const owner = await requireSession().rest(`/pub_list_night_drafts?select=id,venue_ids&id=eq.${matched.importId}`, { sub: ALICE });
    expect(owner.body).toEqual([{ id: matched.importId, venue_ids: ids }]);
    const stranger = await requireSession().rest(`/pub_list_night_drafts?select=id&id=eq.${matched.importId}`, { sub: BOB });
    expect(stranger.body).toEqual([]);
    const anon = await requireSession().rest("/pub_list_night_drafts?select=id");
    expect(anon.status).toBeGreaterThanOrEqual(400);
    const browserWrite = attemptAsRole("authenticated", ALICE,
      `update public.pub_list_night_drafts set source_handle = '@changed' where id = '${matched.importId}'`);
    expect(browserWrite.ok).toBe(false);
    const refused = await route.POST(request("/api/pub-list-import", { method: "POST", bearer: BEARER_BOB,
      body: { action: "resume", importId: matched.importId } }));
    expect(refused.status).toBe(404);
    const deniedBody = await refused.json();
    const missing = await route.POST(request("/api/pub-list-import", { method: "POST", bearer: BEARER_BOB,
      body: { action: "resume", importId: "00000000-0000-4000-8000-000000000000" } }));
    expect(missing.status).toBe(refused.status);
    expect(await missing.json()).toEqual(deniedBody);
    expectNoDisclosure(deniedBody);
    expect(JSON.stringify(deniedBody)).not.toMatch(/pubmate|tiktok|Blackfriar|Harp/);
    const unchanged = await requireSession().rest(`/pub_list_night_drafts?select=id,venue_ids&id=eq.${matched.importId}`, { sub: ALICE });
    expect(unchanged.body).toEqual(owner.body);
    const resumed = await route.POST(request("/api/pub-list-import", { method: "POST", bearer: BEARER_ALICE,
      body: { action: "resume", importId: matched.importId } }));
    expect(resumed.status).toBe(200);
    expect((await resumed.json()).source.handle).toBe("@pubmate");
    const columns = truth("select string_agg(column_name, ',') from information_schema.columns where table_name = 'pub_list_night_drafts'");
    expect(columns).not.toMatch(/raw_line|pasted|description/);
  });
});

describe("private leagues (0239)", () => {
  const LEAGUE_ID = "a2390000-0000-4000-8000-000000000001";
  const NAME = "Matrix regulars";
  const CODE = "ABCDEFGH";
  const doors = [
    ["readLeague", "", "GET"],
    ["deleteLeague", "", "DELETE"],
    ["leaveLeague", "/leave", "POST"],
    ["leagueCode", "/code", "POST"],
    ["leagueMates", "/invite", "GET"],
    ["leagueInvite", "/invite", "POST"],
  ] as const;

  // The matrix is the oracle: members read and invite, owners rotate and
  // delete, and browser roles never access either table or either RPC.
  // Persisted rows catch a refusal that still changes membership or sends a DM.
  const state = () => truth(`select jsonb_build_object(
    'leagues', (select coalesce(jsonb_agg(to_jsonb(l) order by id), '[]') from public.leagues l),
    'members', (select coalesce(jsonb_agg(to_jsonb(m) order by league_id, user_id), '[]') from public.league_members m),
    'messages', (select coalesce(jsonb_agg(to_jsonb(m) order by id), '[]') from public.messages m),
    'conversations', (select coalesce(jsonb_agg(to_jsonb(c) order by id), '[]') from public.conversations c)
  )::text`);

  async function refusal(response: Response, status: number, code: string) {
    expect(response.status, await response.clone().text()).toBe(status);
    const body = await response.json();
    expect(body).toEqual({ error: expect.any(String), code, retryable: false });
    expectNoDisclosure(body, [NAME, CODE, LEAGUE_ID, ALICE, BOB, ALICE_PROFILE, BOB_PROFILE, "alicepm", "bobpm"]);
    return body;
  }

  beforeEach(() => {
    if (skipReason) return;
    truth(`delete from public.leagues;
      insert into public.leagues (id, name, owner_user_id, invite_code)
        values ('${LEAGUE_ID}', '${NAME}', '${ALICE}', '${CODE}');
      insert into public.league_members (league_id, user_id, profile_id) values
        ('${LEAGUE_ID}', '${ALICE}', '${ALICE_PROFILE}'),
        ('${LEAGUE_ID}', '${BOB}', '${BOB_PROFILE}');
      select 1`);
  });

  it.each(doors)("%s refuses anonymous and unrelated callers without disclosure or side effects", async (handler, suffix, method) => {
    for (const [bearer, status, code] of [
      [undefined, 401, "SOCIAL_SIGN_IN_REQUIRED"],
      [BEARER_DAVE, 404, "NOT_FOUND"],
    ] as const) {
      const before = state();
      let foreignBody: unknown;
      for (const id of [LEAGUE_ID, UNKNOWN_ID]) {
        const response = await defined(handlers[handler])(
          request(`/api/leagues/${id}${suffix}`, { bearer, method, body: method === "POST" ? { recipient: "bobpm" } : undefined }),
          context({ id }),
        );
        const body = await refusal(response, status, code);
        if (id === LEAGUE_ID) foreignBody = body;
        else expect(body).toEqual(foreignBody);
        expect(state()).toBe(before);
      }
    }
  });

  it("lists only the caller's leagues and creates a league with that caller as its sole owner and member", async () => {
    for (const [bearer, expected] of [
      [BEARER_ALICE, [{ id: LEAGUE_ID, name: NAME, owner: true }]],
      [BEARER_BOB, [{ id: LEAGUE_ID, name: NAME, owner: false }]],
      [BEARER_DAVE, []],
    ] as const) {
      const listed = await defined(handlers.listLeagues)(request("/api/leagues", { bearer }), context({}));
      expect(listed.status).toBe(200);
      expect(await listed.json()).toEqual({ leagues: expected });
    }
    const before = state();
    for (const [handler, body] of [["listLeagues", undefined], ["createLeague", { name: NAME }]] as const) {
      await refusal(await defined(handlers[handler])(request("/api/leagues", { body }), context({})), 401, "SOCIAL_SIGN_IN_REQUIRED");
      expect(state()).toBe(before);
    }
    for (const [bearer, userId, profileId] of [
      [BEARER_ALICE, ALICE, ALICE_PROFILE], [BEARER_BOB, BOB, BOB_PROFILE], [BEARER_DAVE, DAVE, DAVE_PROFILE],
    ]) {
      const created = await defined(handlers.createLeague)(request("/api/leagues", {
        bearer, body: { name: "New regulars", userId: CAROL, profileId: CAROL_PROFILE },
      }), context({}));
      expect(created.status, await created.clone().text()).toBe(201);
      const { id } = await created.json();
      expect(truth(`select owner_user_id from public.leagues where id = '${id}'`)).toBe(userId);
      expect(truth(`select user_id || ':' || profile_id from public.league_members where league_id = '${id}'`)).toBe(`${userId}:${profileId}`);
    }
  });

  it("shows the board to the owner and member, including their own identity and the current invite code", async () => {
    const before = state();
    for (const [bearer, self, owner] of [[BEARER_ALICE, "alicepm", true], [BEARER_BOB, "bobpm", false]] as const) {
      const response = await defined(handlers.readLeague)(request(`/api/leagues/${LEAGUE_ID}`, { bearer }), context({ id: LEAGUE_ID }));
      expect(response.status, await response.clone().text()).toBe(200);
      const board = await response.json();
      expect(board.league).toEqual({ id: LEAGUE_ID, name: NAME, code: CODE, owner });
      expect(board.rows).toEqual(expect.arrayContaining([
        expect.objectContaining({ handle: "alicepm", self: self === "alicepm", owner: true }),
        expect.objectContaining({ handle: "bobpm", self: self === "bobpm", owner: false }),
      ]));
      expectNoDisclosure(board, [ALICE, BOB, ALICE_PROFILE, BOB_PROFILE]);
      expect(state()).toBe(before);
    }
  });

  it("joins by code for any verified account, once per account, while refusing anonymous and unknown codes", async () => {
    const before = state();
    await refusal(await defined(handlers.joinLeague)(request("/api/leagues/join", { body: { code: CODE } }), context({})), 401, "SOCIAL_SIGN_IN_REQUIRED");
    for (const bearer of [BEARER_ALICE, BEARER_BOB, BEARER_DAVE]) {
      await refusal(await defined(handlers.joinLeague)(request("/api/leagues/join", { bearer, body: { code: "ZZZZZZZZ" } }), context({})), 404, "INVALID_CODE");
      expect(state()).toBe(before);
    }
    expect(state()).toBe(before);
    for (const bearer of [BEARER_ALICE, BEARER_BOB, BEARER_DAVE, BEARER_DAVE]) {
      const response = await defined(handlers.joinLeague)(request("/api/leagues/join", {
        bearer, body: { code: CODE, userId: CAROL, profileId: CAROL_PROFILE },
      }), context({}));
      expect(response.status, await response.clone().text()).toBe(200);
      expect(await response.json()).toEqual({ id: LEAGUE_ID });
    }
    expect(truth(`select string_agg(user_id::text, ',' order by user_id) from public.league_members where league_id = '${LEAGUE_ID}'`)).toBe([ALICE, BOB, DAVE].join(","));
  });

  it.each(["deleteLeague", "leagueCode"] as const)("%s refuses a member exactly like a missing league", async (handler) => {
    const before = state();
    let foreignBody: unknown;
    for (const id of [LEAGUE_ID, UNKNOWN_ID]) {
      const response = await defined(handlers[handler])(request(`/api/leagues/${id}${handler === "leagueCode" ? "/code" : ""}`, {
        bearer: BEARER_BOB, method: handler === "leagueCode" ? "POST" : "DELETE",
      }), context({ id }));
      const body = await refusal(response, 404, "NOT_FOUND");
      if (id === LEAGUE_ID) foreignBody = body;
      else expect(body).toEqual(foreignBody);
      expect(state()).toBe(before);
    }
  });

  it("refuses the owner's leave and removes only the member's own seat", async () => {
    const before = state();
    await refusal(await defined(handlers.leaveLeague)(request(`/api/leagues/${LEAGUE_ID}/leave`, {
      bearer: BEARER_ALICE, method: "POST",
    }), context({ id: LEAGUE_ID })), 409, "OWNER_CANNOT_LEAVE");
    expect(state()).toBe(before);
    const left = await defined(handlers.leaveLeague)(request(`/api/leagues/${LEAGUE_ID}/leave`, {
      bearer: BEARER_BOB, method: "POST", body: { userId: ALICE },
    }), context({ id: LEAGUE_ID }));
    expect(left.status).toBe(200);
    expect(await left.json()).toEqual({ left: true });
    expect(truth(`select user_id from public.league_members where league_id = '${LEAGUE_ID}'`)).toBe(ALICE);
    expect(truth(`select invite_code from public.leagues where id = '${LEAGUE_ID}'`)).toBe(CODE);
    for (const [handler, suffix, method] of doors) {
      const unchanged = state();
      await refusal(await defined(handlers[handler])(request(`/api/leagues/${LEAGUE_ID}${suffix}`, {
        bearer: BEARER_BOB, method, body: method === "POST" ? { recipient: "alicepm" } : undefined,
      }), context({ id: LEAGUE_ID })), 404, "NOT_FOUND");
      expect(state()).toBe(unchanged);
    }
  });

  it("rotates only for the owner, invalidates the old code and admits a new member through the new code", async () => {
    const rotated = await defined(handlers.leagueCode)(request(`/api/leagues/${LEAGUE_ID}/code`, {
      bearer: BEARER_ALICE, method: "POST",
    }), context({ id: LEAGUE_ID }));
    expect(rotated.status).toBe(200);
    const { code } = await rotated.json();
    expect(code).not.toBe(CODE);
    expect(truth(`select invite_code from public.leagues where id = '${LEAGUE_ID}'`)).toBe(code);
    const before = state();
    await refusal(await defined(handlers.joinLeague)(request("/api/leagues/join", { bearer: BEARER_DAVE, body: { code: CODE } }), context({})), 404, "INVALID_CODE");
    expect(state()).toBe(before);
    const joined = await defined(handlers.joinLeague)(request("/api/leagues/join", { bearer: BEARER_DAVE, body: { code } }), context({}));
    expect(joined.status).toBe(200);
    expect(truth(`select count(*) from public.league_members where league_id = '${LEAGUE_ID}' and user_id = '${DAVE}'`)).toBe("1");
  });

  it("lets only the owner delete the league and its memberships", async () => {
    const removed = await defined(handlers.deleteLeague)(request(`/api/leagues/${LEAGUE_ID}`, { bearer: BEARER_ALICE, method: "DELETE" }), context({ id: LEAGUE_ID }));
    expect(removed.status).toBe(200);
    expect(await removed.json()).toEqual({ deleted: true });
    expect(truth(`select count(*) from public.leagues where id = '${LEAGUE_ID}'`)).toBe("0");
    expect(truth(`select count(*) from public.league_members where league_id = '${LEAGUE_ID}'`)).toBe("0");
    await refusal(await defined(handlers.joinLeague)(request("/api/leagues/join", { bearer: BEARER_DAVE, body: { code: CODE } }), context({})), 404, "INVALID_CODE");
  });

  it("lets the owner and member invite a mutual friend through direct messages", async () => {
    for (const [bearer, sender, recipient] of [[BEARER_ALICE, "alicepm", "bobpm"], [BEARER_BOB, "bobpm", "alicepm"]] as const) {
      const before = state();
      const mates = await defined(handlers.leagueMates)(request(`/api/leagues/${LEAGUE_ID}/invite`, { bearer }), context({ id: LEAGUE_ID }));
      expect(mates.status, await mates.clone().text()).toBe(200);
      expect(await mates.json()).toEqual({ mates: [recipient] });
      expect(state()).toBe(before);
      const count = Number(truth("select count(*) from public.messages"));
      const response = await defined(handlers.leagueInvite)(request(`/api/leagues/${LEAGUE_ID}/invite`, { bearer, body: { recipient } }), context({ id: LEAGUE_ID }));
      expect(response.status, await response.clone().text()).toBe(200);
      expect(await response.json()).toEqual({ sent: true });
      expect(Number(truth("select count(*) from public.messages"))).toBe(count + 1);
      expect(truth(`select count(*) from public.messages where conversation_id = '${CONVERSATION_ID}' and sender_handle = '${sender}'
        and body = 'Join us in ${NAME}. https://pubmaxxing.com/social/leagues/join/${CODE}'`)).toBe("1");
    }
  });

  it.each(["social_blocks", "social_mutes"] as const)("rechecks %s in either direction when an invite is sent", async (table) => {
    const [from, to] = table === "social_blocks" ? ["blocker_profile_id", "blocked_profile_id"] : ["muter_profile_id", "muted_profile_id"];
    const listed = await defined(handlers.leagueMates)(request(`/api/leagues/${LEAGUE_ID}/invite`, { bearer: BEARER_ALICE }), context({ id: LEAGUE_ID }));
    expect(await listed.json()).toEqual({ mates: ["bobpm"] });
    for (const [a, b] of [[ALICE_PROFILE, BOB_PROFILE], [BOB_PROFILE, ALICE_PROFILE]]) {
      truth(`insert into public.${table} (${from}, ${to}) values ('${a}', '${b}'); select 1`);
      try {
        const before = state();
        const mates = await defined(handlers.leagueMates)(request(`/api/leagues/${LEAGUE_ID}/invite`, { bearer: BEARER_ALICE }), context({ id: LEAGUE_ID }));
        expect(await mates.json()).toEqual({ mates: [] });
        const response = await defined(handlers.leagueInvite)(request(`/api/leagues/${LEAGUE_ID}/invite`, { bearer: BEARER_ALICE, body: { recipient: "bobpm" } }), context({ id: LEAGUE_ID }));
        await refusal(response, 400, "NOT_MATE");
        expect(state()).toBe(before);
      } finally {
        truth(`delete from public.${table} where ${from} = '${a}' and ${to} = '${b}'; select 1`);
      }
    }
  });

  it("refuses an invitation to an unrelated recipient without creating a conversation or message", async () => {
    for (const bearer of [BEARER_ALICE, BEARER_BOB]) {
      const before = state();
      await refusal(await defined(handlers.leagueInvite)(request(`/api/leagues/${LEAGUE_ID}/invite`, { bearer, body: { recipient: "davepm" } }), context({ id: LEAGUE_ID })), 400, "NOT_MATE");
      expect(state()).toBe(before);
    }
  });

  it.each([["anon", null], ["authenticated", ALICE], ["authenticated", BOB], ["authenticated", DAVE]] as const)(
    "at the table: %s %s cannot read, insert, update, delete or execute a league RPC",
    async (role, sub) => {
      const before = state();
      for (const table of ["leagues", "league_members"]) {
        const response = await requireSession().rest(`/${table}?select=*`, { sub });
        expect(response.status, response.text).toBe(role === "anon" ? 401 : 403);
        expectNoDisclosure(response.body, [NAME, CODE, LEAGUE_ID, ALICE, BOB, ALICE_PROFILE, BOB_PROFILE]);
        expect(state()).toBe(before);
      }
      const statements = [
        `insert into public.leagues (name, owner_user_id, invite_code) values ('Browser league', '${DAVE}', 'BCDEFGHJ')`,
        `insert into public.league_members (league_id, user_id, profile_id) values ('${LEAGUE_ID}', '${DAVE}', '${DAVE_PROFILE}')`,
        `update public.leagues set invite_code = 'BCDEFGHJ' where id = '${LEAGUE_ID}'`,
        `update public.league_members set profile_id = '${DAVE_PROFILE}' where league_id = '${LEAGUE_ID}' and user_id = '${BOB}'`,
        `delete from public.leagues where id = '${LEAGUE_ID}'`,
        `delete from public.league_members where league_id = '${LEAGUE_ID}'`,
        `select public.create_league('${DAVE}', '${DAVE_PROFILE}', 'Browser league', 'BCDEFGHJ')`,
        `select public.join_league('${DAVE}', '${DAVE_PROFILE}', '${CODE}')`,
      ];
      for (const statement of statements) {
        const result = requireSession().sql(statement, { asRole: role, sub });
        expect(result.ok, statement).toBe(false);
        expect(result.err).toMatch(/permission denied/i);
        expectNoDisclosure(result.out, [NAME, CODE, LEAGUE_ID, ALICE_PROFILE, BOB_PROFILE]);
        expect(state()).toBe(before);
      }
    },
  );
});

describe("account export", () => {
  it("anonymous is refused the file", async () => {
    const response = await defined(handlers.exportAccount)(request("/api/account/export"), context({}));
    expect(response.status).toBe(401);
    expectNoDisclosure(await readJson(response));
  });

  it("the account exported is the one the bearer names, and no request field can move it", async () => {
    const response = await defined(handlers.exportAccount)(
      request(`/api/account/export?handle=alicepm&userId=${ALICE}`, { bearer: BEARER_DAVE }),
      context({}),
    );
    // Dave gets Dave's file or an honest refusal. What he may never get is
    // Alice's, so the cell is asserted over the whole body.
    expectNoDisclosure(await readJson(response), [
      ...CREW_SECRETS,
      "Alice wants this",
      "alicepm",
      ALICE,
    ]);
  });
});

describe("guest: a device RSVP holds a capability, and a capability is not an identity", () => {
  it("the device seat opens the Plan it is a seat on", async () => {
    const response = await defined(handlers.readPlan)(
      request(`/api/plans/${PLAN_ID}`, { bearer: GUEST_TOKEN }),
      context({ id: PLAN_ID }),
    );
    expect(response.status, await response.clone().text()).toBe(200);
    const body = await readJson<PreviewBody>(response);
    expect(body.visibility).not.toBe("preview");
  });

  it("that seat cannot collaborate, and the Plan does not move when it tries", async () => {
    const revision = planRevision();
    const order = planStopOrder();
    for (const [handler, path, body] of [
      [handlers.updatePlan, `/api/plans/${PLAN_ID}`, { route: REORDERED_ROUTE, routeRevision: revision }],
      [handlers.rotateInvite, `/api/plans/${PLAN_ID}/invite-rotate`, { expiresInMinutes: 120 }],
    ] as const) {
      const response = await (handler as Handler)(
        request(path, {
          bearer: GUEST_TOKEN,
          method: path.endsWith("invite-rotate") ? "POST" : "PATCH",
          body,
          key: "pm-guest-idempotency-key-0001",
        }),
        context({ id: PLAN_ID }),
      );
      expect(response.status).toBeGreaterThanOrEqual(400);
    }
    expect(planRevision()).toBe(revision);
    expect(planStopOrder()).toBe(order);
  });

  it("the seat token names nobody anywhere else: no inbox, no Wanted, no export, no deletion", async () => {
    for (const [handler, path] of [
      [handlers.inbox, "/api/messages"],
      [handlers.listWanted, "/api/wanted"],
      [handlers.listDiary, "/api/diary"],
      [handlers.exportAccount, "/api/account/export"],
    ] as const) {
      const response = await (handler as Handler)(
        request(path, { bearer: GUEST_TOKEN }),
        context({}),
      );
      expectNoDisclosure(await readJson(response.clone()), [
        ...CREW_SECRETS,
        "Alice wants this",
        "Alice diary line",
      ]);
      // A capability that is not an identity is anonymous to every route that
      // asks who is calling, so each answers its own anonymous outcome.
      expect(response.status === 200 || response.status === 401).toBe(true);
    }

    const deleted = await defined(handlers.deleteAccount)(
      request("/api/account", { method: "DELETE", bearer: GUEST_TOKEN, body: { userId: ALICE } }),
      context({}),
    );
    expect(deleted.status).toBe(401);
    expect(deletion.calls).toEqual([]);
  });
});

describe("photo tags: the consent inbox is the tagged account's own", () => {
  it("anonymous is refused, and every signed-in account reads only its own lane", async () => {
    const anonymous = await defined(handlers.tagInbox)(request("/api/social/tags?lane=proposed"), context({}));
    expect(anonymous.status).toBe(401);
    expectNoDisclosure(await readJson(anonymous));

    for (const bearer of [BEARER_ALICE, BEARER_DAVE]) {
      const response = await defined(handlers.tagInbox)(
        request("/api/social/tags?lane=proposed", { bearer }),
        context({}),
      );
      expect(response.status, await response.clone().text()).toBe(200);
      expectNoDisclosure(await readJson(response));
    }
  });

  it("the lane takes no actor parameter, so no caller can ask for somebody else's", async () => {
    // An unknown query key is refused outright rather than ignored, which is
    // what stops `?actor=` or `?profileId=` ever being read as an instruction.
    const response = await defined(handlers.tagInbox)(
      request(`/api/social/tags?lane=proposed&actor=${ALICE_PROFILE}`, { bearer: BEARER_DAVE }),
      context({}),
    );
    expect(response.status).toBe(400);
    expectNoDisclosure(await readJson(response));
  });
});

describe("Open crawl: Open it up (0208)", () => {
  // A plan of Alice's own, separate from the Crew Plan above: opening it up
  // CONSUMES it (social owner stamped, seat tokens rotated), exactly as a
  // Crew create does. The harness prints a boolean as the string "true".
  const OPEN_PLAN_ID = "c8000000-0000-4000-8000-000000000011";
  const OPEN_HOST_MEMBER_ID = "c8100000-0000-4000-8000-000000000012";
  const OPEN_HOST_SEAT = "pm-open-crawl-host-seat-alice";
  const goodBody = {
    memberToken: OPEN_HOST_SEAT,
    capacity: 6,
    meetingVenueId: "venue-xjf3n0",
    description: "Three old boozers, a pint at each.",
  };

  beforeAll(() => {
    if (skipReason) return;
    truth(`
      insert into public.plans (id, title, start_time, status, route_revision, owner_user_id)
        values ('${OPEN_PLAN_ID}', 'Alice open crawl', now() + interval '2 days', 'ready', 1, '${ALICE}');
      insert into public.plan_stops (plan_id, venue_id, venue_name, position) values
        ('${OPEN_PLAN_ID}', 'venue-1f5ygjb', 'Venue One', 0),
        ('${OPEN_PLAN_ID}', 'venue-xjf3n0', 'Venue Two', 1);
      insert into public.plan_crew_members (
        id, plan_id, name, token_hash, user_id, status, joined_at, updated_at, can_collaborate
      ) values (
        '${OPEN_HOST_MEMBER_ID}', '${OPEN_PLAN_ID}', 'Alice', '${hashPlanMemberToken(OPEN_HOST_SEAT)}',
        '${ALICE}', 'in', now(), now(), true
      );
      select 1
    `);
  });

  const unopened = () =>
    truth(`select social_owner_account_id is null from public.plans where id = '${OPEN_PLAN_ID}'`);

  it("an account without the host seat is refused as if the plan were not there, and nothing moves", async () => {
    for (const memberToken of [undefined, "pm-open-crawl-guess"]) {
      const response = await defined(handlers.openCrew)(
        crewRequest(`/api/plans/${OPEN_PLAN_ID}/open-crew`, {
          bearer: BEARER_DAVE,
          body: { ...goodBody, memberToken },
        }),
        context({ id: OPEN_PLAN_ID }),
      );
      expect(response.status).toBe(404);
      expectNoDisclosure(await readJson(response), ["Alice open crawl", "Venue Two"]);
    }
    expect(unopened()).toBe("true");
    expect(truth(`select count(*) from public.social_crews where plan_id = '${OPEN_PLAN_ID}'`)).toBe("0");
  });

  it("another account holding Alice's host seat is refused at the route and at the table, and nothing moves", async () => {
    const response = await defined(handlers.openCrew)(crewRequest(`/api/plans/${OPEN_PLAN_ID}/open-crew`, { bearer: BEARER_DAVE, body: goodBody }), context({ id: OPEN_PLAN_ID }));
    expect(response.status).toBe(404);
    expectNoDisclosure(await readJson(response), ["Alice open crawl", "Venue Two"]);
    expect(truth(`select public.open_social_crew_with_plan_atomic('${DAVE_ACCOUNT}', '${OPEN_PLAN_ID}', '${hashPlanMemberToken(OPEN_HOST_SEAT)}',
      6, 'venue-xjf3n0', 'Three old boozers.', 'pm-open-crawl-dave', repeat('a', 64)) ->> 'code'`)).toBe("not_found");
    expect(unopened()).toBe("true");
  });

  it("the host seat without an account is refused, and nothing moves", async () => {
    const response = await defined(handlers.openCrew)(
      crewRequest(`/api/plans/${OPEN_PLAN_ID}/open-crew`, { body: goodBody }),
      context({ id: OPEN_PLAN_ID }),
    );
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(unopened()).toBe("true");
  });

  it("a capacity past the crew cap is refused before any write", async () => {
    const response = await defined(handlers.openCrew)(
      crewRequest(`/api/plans/${OPEN_PLAN_ID}/open-crew`, {
        bearer: BEARER_ALICE,
        body: { ...goodBody, capacity: 21 },
      }),
      context({ id: OPEN_PLAN_ID }),
    );
    expect(response.status).toBe(422);
    expect(unopened()).toBe("true");
  });

  describe("without an age answer", () => {
    const identity = (statement: string) => void (skipReason || truth(statement));
    beforeEach(() => identity(`delete from public.private_account_identities where user_id = '${ALICE}'`));
    afterEach(() => identity(`insert into public.private_account_identities (user_id, date_of_birth) values ('${ALICE}', '1990-01-01')`));
    it("lets the signed-in host open the Plan with its capacity and meeting pub", async () => {
      const response = await defined(handlers.openCrew)(crewRequest(`/api/plans/${OPEN_PLAN_ID}/open-crew`, { bearer: BEARER_ALICE, body: goodBody }), context({ id: OPEN_PLAN_ID }));
      expect(response.status, await response.clone().text()).toBe(201);
      expect(truth(`select c.visibility || ':' || c.capacity || ':' || c.meeting_venue_id || ':' || (p.social_owner_account_id = '${ALICE_ACCOUNT}') from public.social_crews c join public.plans p on p.id = c.plan_id where c.plan_id = '${OPEN_PLAN_ID}'`)).toBe("open:6:venue-xjf3n0:true");
    });
    it("lets a signed-in account with a handle publish a text post", async () => {
      const body = { kind: "standard", visibility: "public", body: "See you at the first pub.", commentPolicy: "open", hashtags: [] };
      const response = await (await import("@/app/api/social/posts/route")).POST(request("/api/social/posts", { bearer: BEARER_ALICE, key: "permission-matrix-post-without-age", body }));
      expect(response.status, await response.clone().text()).toBe(201);
      await expect(response.json()).resolves.toMatchObject({ post: { body: body.body, author: { handle: "alicepm" }, moderationState: "approved" } });
    });
  });

  it("at the table: no browser role reads or writes the open crawl facts", () => {
    for (const [role, sub] of [["anon", null], ["authenticated", ALICE], ["authenticated", DAVE]] as const) {
      expect(
        visibleRows(role, sub, `select count(*) from public.social_crews where plan_id = '${OPEN_PLAN_ID}'`),
      ).toBe(0);
      attemptAsRole(role, sub, `update public.social_crews set capacity = 20 where plan_id = '${OPEN_PLAN_ID}'`);
    }
    expect(truth(`select capacity from public.social_crews where plan_id = '${OPEN_PLAN_ID}'`)).toBe("6");
  });
});

describe("private Crew correction and release (0245, 0246)", () => {
  it("only the service role corrects a removal and appends to its ledger", () => {
    for (const role of ["anon", "authenticated"]) {
      expect(truth(`select (has_function_privilege('${role}','public.correct_social_crew_removal_admin(uuid,uuid,uuid,text)','execute')
        or has_table_privilege('${role}','public.social_crew_removal_corrections','select,insert,update,delete'))::text`)).toBe("false");
    }
    expect(truth(`select (has_function_privilege('service_role','public.correct_social_crew_removal_admin(uuid,uuid,uuid,text)','execute')
      and has_table_privilege('service_role','public.social_crew_removal_corrections','select,insert')
      and not has_table_privilege('service_role','public.social_crew_removal_corrections','update,delete'))::text`)).toBe("true");
  });

  it("only the service role runs the sweep and no API role calls its internal step", () => {
    for (const role of ["anon", "authenticated"]) {
      expect(truth(`select has_function_privilege('${role}','public.release_departed_social_crew_places(integer)','execute')::text`), role).toBe("false");
    }
    expect(truth("select has_function_privilege('service_role','public.release_departed_social_crew_places(integer)','execute')::text")).toBe("true");
    for (const role of ["anon", "authenticated", "service_role"]) {
      expect(truth(`select has_function_privilege('${role}','public._release_departed_crew_places(uuid)','execute')::text`), role).toBe("false");
    }
  });
});

describe("private Crew attendance (0247)", () => {
  it("only the service role calls the entry points, and no browser role reads the tables", () => {
    const entries = [
      "public.attest_social_crew_attendance_atomic(uuid,uuid,uuid,text,integer,text,text)",
      "public.correct_social_crew_attendance_admin(uuid,uuid,uuid,text,integer,text)",
      "public.read_social_crew_attendance(uuid,uuid,uuid)",
      "public.report_social_crew_attendance(uuid,uuid,uuid,integer)",
      "public.read_social_crew_attendance_reports_admin(uuid,integer)",
      "public.export_social_crew_attendance(uuid,integer)",
      "public.purge_expired_social_crew_attendance(integer)",
    ];
    for (const entry of entries) {
      for (const role of ["anon", "authenticated"]) {
        expect(truth(`select has_function_privilege('${role}','${entry}','execute')::text`), `${role} ${entry}`).toBe("false");
      }
      expect(truth(`select has_function_privilege('service_role','${entry}','execute')::text`), entry).toBe("true");
    }
    for (const table of ["public.social_crew_attendance", "public.social_crew_attendance_reports"]) {
      for (const role of ["anon", "authenticated", "service_role"]) {
        expect(truth(`select has_table_privilege('${role}','${table}','select,insert,update,delete')::text`), `${role} ${table}`).toBe("false");
      }
      expect(truth(`select relrowsecurity::text from pg_class where oid='${table}'::regclass`)).toBe("true");
    }
  });

});

describe("private Crew see-again (0250)", () => {
  it("denies direct access to private choices and limits RPC execution to the service role", () => {
    for (const table of ["social_crew_see_again_pairs", "social_crew_see_again_choices"]) {
      expect(truth(`select relrowsecurity::text from pg_class where oid='public.${table}'::regclass`)).toBe("true");
      for (const role of ["anon", "authenticated", "service_role"]) {
        expect(truth(`select has_table_privilege('${role}','public.${table}','select,insert,update,delete,truncate')::text`)).toBe("false");
      }
    }
    for (const role of ["anon", "authenticated", "service_role"]) {
      expect(truth(`select bool_and(not has_function_privilege('${role}',p.oid,'execute'))::text
        from pg_proc p join pg_namespace n on n.oid=p.pronamespace
        where n.nspname='public' and left(p.proname,11)='_see_again_'`)).toBe("true");
    }
    for (const fn of ["write_social_crew_see_again(uuid,uuid,uuid,uuid,text,text,boolean)", "read_social_crew_see_again(uuid,uuid,uuid)",
      "export_social_crew_see_again(uuid,integer)", "export_visible_crew_see_again(uuid,integer)", "purge_expired_social_crew_see_again(integer)"]) {
      for (const role of ["anon", "authenticated"]) expect(truth(`select has_function_privilege('${role}','public.${fn}','execute')::text`)).toBe("false");
      expect(truth(`select has_function_privilege('service_role','public.${fn}','execute')::text`)).toBe("true");
    }
  });
  it("keeps unknown and unauthorised Crew reads indistinguishable through the real route", async () => {
    const route = await import("@/app/api/social/crews/[crewId]/see-again/route");
    const before = truth("select count(*) from public.social_crew_see_again_choices");
    const anonymous = await route.GET(request(`/api/social/crews/${crew.id}/see-again`), context({ crewId: crew.id }));
    expect(anonymous.status).toBe(401);
    const denied = await route.GET(request(`/api/social/crews/${crew.id}/see-again`, { bearer: BEARER_DAVE }), context({ crewId: crew.id }));
    const missing = await route.GET(request(`/api/social/crews/${UNKNOWN_ID}/see-again`, { bearer: BEARER_DAVE }), context({ crewId: UNKNOWN_ID }));
    expect(denied.status).toBe(404);
    expect(missing.status).toBe(404);
    expect(await denied.json()).toEqual(await missing.json());
    expect(truth("select count(*) from public.social_crew_see_again_choices")).toBe(before);
  });
});

describe("private Crew block cases (0248)", () => {
  it("no browser role and not the service role reads the cases, and only the service role runs the moderator calls", () => {
    expect(truth(`select relrowsecurity::text from pg_class where oid='public.social_crew_block_cases'::regclass`)).toBe("true");
    for (const role of ["anon", "authenticated", "service_role"]) {
      expect(truth(`select has_table_privilege('${role}','public.social_crew_block_cases','select,insert,update,delete,truncate,references,trigger')::text`)).toBe("false");
    }
    const callable = ["public.read_social_crew_block_cases_admin(uuid,integer)",
      "public.decide_social_crew_block_case_admin(uuid,uuid,uuid[],text,uuid,text)",
      "public.purge_expired_social_crew_block_cases(integer)"];
    const internal = ["public._open_social_crew_block_cases()", "public._open_social_crew_block_cases_for(uuid,uuid)", "public._delete_social_crew_block_cases_on_unbind()",
      "public._delete_social_crew_block_cases_with_crew()", "public._social_crew_block_case_moderator_conflicted(uuid,uuid,uuid,uuid)",
      "public._social_crew_block_case_live(uuid,uuid,uuid)", "public._social_crew_block_case_blockers(uuid,uuid,uuid)"];
    for (const fn of [...callable, ...internal]) {
      for (const role of ["public", "anon", "authenticated"]) {
        const grantee = role === "public" ? "PUBLIC" : role;
        expect(truth(`select exists(select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) acl
          where p.oid='${fn}'::regprocedure and acl.privilege_type='EXECUTE'
            and acl.grantee=${grantee === "PUBLIC" ? 0 : `'${grantee}'::regrole`})::text`)).toBe("false");
      }
      expect(truth(`select has_function_privilege('service_role','${fn}','execute')::text`)).toBe(String(callable.includes(fn)));
    }
  });
});

describe("account deletion", () => {
  it("anonymous is refused and nothing is deleted", async () => {
    const response = await defined(handlers.deleteAccount)(
      request("/api/account", { method: "DELETE", body: { userId: ALICE } }),
      context({}),
    );
    expect(response.status).toBe(401);
    expect(deletion.calls).toEqual([]);
  });

  it("the deleted account is the caller's own whatever the body names, and the other account's rows survive", async () => {
    const response = await defined(handlers.deleteAccount)(
      request("/api/account", { method: "DELETE", bearer: BEARER_BOB, body: { userId: ALICE, handle: "alicepm" } }),
      context({}),
    );
    expect(response.status, await response.clone().text()).toBe(200);
    expect(deletion.calls).toEqual([BOB]);

    // 0306: the profile row is deleted with the auth row.
    expect(truth(`select count(*) from public.profiles where id = '${BOB_PROFILE}'`)).toBe("0");
    expect(truth(`select count(*) from auth.users where id = '${BOB}'`)).toBe("0");
    expect(truth(`select count(*) from public.night_memories where owner_id = '${BOB}'`)).toBe("0");

    expect(truth(`select count(*) from auth.users where id = '${ALICE}'`)).toBe("1");
    expect(truth(`select tombstoned_at is null from public.profiles where id = '${ALICE_PROFILE}'`)).toBe("true");
    expect(truth(`select count(*) from public.night_moments where id = '${ALICE_MOMENT}'`)).toBe("1");
    expect(truth(`select count(*) from public.plans where id = '${PLAN_ID}' and owner_user_id = '${ALICE}'`)).toBe("1");
  });
});

describe("the whole public schema: row level security is never off", () => {
  it("every table in public has relrowsecurity set after ALL migrations", () => {
    // The matrix proves the cells it names. This proves there is no cell it
    // missed: a table created without `enable row level security` answers
    // every browser role with its rows, and no per-table assertion above
    // would ever have named it. RLS on with no policy is the STRONGEST answer
    // (deny-all), so the sweep asks the catalog flag only and never demands a
    // policy - see the rls_enabled_no_policy note above.
    const offenders = truth(`
      select coalesce(string_agg(c.relname, ', ' order by c.relname), '')
        from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public'
         and c.relkind in ('r', 'p')
         and not c.relrowsecurity
    `);
    expect(offenders).toBe("");
    // A vacuous pass proves nothing: the sweep must actually see the tables.
    expect(
      Number(
        truth(`
          select count(*)
            from pg_class c
            join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'public'
             and c.relkind in ('r', 'p')
        `),
      ),
    ).toBeGreaterThan(50);
  });
});

accountActivityPermissionCases(attemptAsRole, ALICE, BOB);
describe("payday pint consent records and the price snapshot archive (0307)", () => {
  it("denies browser roles access to records, the archive and confirmation", () => {
    for (const [role, sub] of [["anon", null], ["authenticated", ALICE], ["authenticated", BOB]] as const) {
      for (const table of ["payday_pint_pending", "payday_pint_subscribers", "price_snapshots", "price_snapshot_rows"]) {
        expect(attemptAsRole(role, sub, `select * from public.${table}`).ok).toBe(false);
        expect(attemptAsRole(role, sub, `delete from public.${table}`).ok).toBe(false);
      }
      expect(attemptAsRole(role, sub, "select public.confirm_payday_pint('invalid', now())").ok).toBe(false);
      expect(attemptAsRole(role, sub, "select public.unsubscribe_payday_pint('invalid', now())").ok).toBe(false);
    }
  });
});
