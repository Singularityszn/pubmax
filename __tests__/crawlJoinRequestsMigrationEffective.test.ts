import { createHash, randomUUID } from "node:crypto";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { asBrowserRole, asServiceRole, postgresSkipReason, startMigratedPostgres, type PostgresSession } from "./helpers/postgres";

vi.mock("server-only", () => ({}));

import { projectSocialCrewRead } from "@/lib/socialCrewProjection.server";

const skipReason = postgresSkipReason();
const migration = "20261202001000_0289_crawl_join_requests";
const invitationInboxMigration = "20261202104500_0292_social_crew_invitation_inbox";
const inviteSeatsMigration = "20261203085000_0296_open_crawl_invite_seats";
const migrations = join(process.cwd(), "supabase/migrations");
const digest = "a".repeat(64);
const hostTokenHash = (plan: string) => createHash("sha256").update(plan).digest("hex");
const missing = { ok: false, code: "not_found" };
let db: PostgresSession;

function rpc(statement: string) {
  const answer = db.sql(asServiceRole(`select to_jsonb(public.${statement})::text`));
  return answer ? JSON.parse(answer) : null;
}

function person() {
  const user = randomUUID();
  const profile = randomUUID();
  const account = randomUUID();
  const handle = `pub_${user.slice(0, 8)}`;
  db.sql(`insert into auth.users(id) values ('${user}');
    insert into public.profiles(id,user_id,handle) values ('${profile}','${user}','${handle}');
    insert into public.private_social_accounts(id,clerk_user_id,supabase_user_id,profile_id)
    values ('${account}','clerk-${user}','${user}','${profile}');`);
  return { user, profile, account, handle };
}

type Person = ReturnType<typeof person>;

function crawl(host: Person, visibility: "private" | "friends" | "open") {
  const plan = randomUUID();
  const link = randomUUID().replaceAll("-", "");
  db.sql(`insert into public.plans(id,title,start_time,status,owner_user_id,invite_token)
      values ('${plan}','Friday in Camden',now()+interval '1 day','ready','${host.user}','${link}');
    insert into public.plan_stops(plan_id,venue_id,venue_name,position) values ('${plan}','pub','Camden Arms',0);
    insert into public.plan_crew_members(plan_id,name,token_hash,status,user_id)
      values ('${plan}','Host','${hostTokenHash(plan)}','in','${host.user}');`);
  const key = randomUUID();
  const publish = visibility === "open"
    ? `open_social_crew_with_plan_atomic('${host.account}','${plan}','${hostTokenHash(plan)}',4,'pub','Friday night','${key}','${digest}')`
    : `create_social_crew_atomic('${host.account}','${plan}','${hostTokenHash(plan)}','${visibility}','${key}','${digest}')`;
  const result = rpc(publish);
  expect(result).toMatchObject({ ok: true, code: "created" });
  return { plan, link, crew: result.crew_id as string, publish };
}

const request = (guest: Person, crew: string, link = "") => rpc(
  `request_social_crew_join_with_invite_atomic('${guest.account}','${crew}','pending','${randomUUID()}','${digest}','${link}',null)`,
);
const admission = (crew: string, guest?: Person, link = "") => rpc(
  `read_crawl_admission('${crew}',${guest ? `'${guest.account}'` : "null"},'${link}',null)`,
);
const decide = (owner: Person, crew: string, id: string, decision = "accepted") => rpc(
  `decide_social_crew_join_request_atomic('${owner.account}','${crew}','${id}','${decision}','${randomUUID()}','${digest}')`,
);
const queue = (host: Person, crew: string) => rpc(`read_social_crew_join_requests('${host.account}','${host.profile}','${crew}')`);
function settings(host: Person, crew: string, accepts: boolean, capacity: number) {
  const revision = Number(db.sql(`select authority_revision from public.social_crews where id='${crew}'`));
  return rpc(`update_crawl_admission_atomic('${host.account}','${crew}',${accepts},${capacity},${revision},'${randomUUID()}','${digest}')`);
}

describe.skipIf(skipReason !== null)("crawl join requests on PostgreSQL", () => {
  beforeAll(async () => {
    db = await startMigratedPostgres({ label: "crawl-join-0289" });
  }, 300_000);
  afterAll(async () => { await db?.stop(); });

  function savedPlan(host: Person) {
    const plan = randomUUID(), hostSeat = randomUUID();
    const link = randomUUID().replaceAll("-", "");
    expect(rpc(`create_plan_idempotent_atomic(
      '${plan}','Friday in Camden',now()+interval '1 day',
      '[{"venueId":"pub","venueName":"Camden Arms"}]','${hostSeat}','Host','${hostTokenHash(plan)}',
      now(),'${plan.replaceAll("-", "").repeat(2)}','${digest}')`)).toBe("created");
    db.sql(`update public.plans set invite_token='${link}',owner_user_id='${host.user}' where id='${plan}'`);
    return { plan, link, hostSeat };
  }
  function rsvp(plan: string, name: string, status: "going" | "maybe", seat = randomUUID()) {
    const guest = randomUUID().replaceAll("-", "");
    return rpc(`upsert_plan_invite_rsvp_membership_atomic(
      '${plan}','${guest}${guest}','${name}','${status}','${seat}',null,
      '${name}','${guest}d${guest.slice(1)}','${guest}e${guest.slice(1)}','${guest}f${guest.slice(1)}',now(),200)`);
  }
  const openPlan = (host: Person, plan: string, capacity: number) => `open_social_crew_with_plan_atomic(
    '${host.account}','${plan}','${hostTokenHash(plan)}',${capacity},'pub','Friday night','${randomUUID()}','${digest}')`;

  it.each([false, true])("keeps a Going guest and their place when the host opens a saved Plan (linked account: %s)", (linked) => {
    const host = person(), visitor = person();
    const { plan, link } = savedPlan(host);
    const guestSeat = randomUUID();
    expect(rsvp(plan, "Example Guest", "going", guestSeat)).toMatchObject({ outcome: "saved", member_id: guestSeat });
    if (linked) {
      db.sql(`update public.plan_crew_members set user_id='${visitor.user}' where id='${guestSeat}'`);
    }
    expect(rsvp(plan, "Maybe Guest", "maybe")).toMatchObject({ outcome: "saved", member_id: null });
    expect(db.sql(`select count(*) from public.plan_crew_members where plan_id='${plan}' and status='in'`)).toBe("2");

    const publish = openPlan(host, plan, 6);
    const opened = rpc(publish);
    expect(opened).toMatchObject({ ok: true, code: "created" });
    const crew = opened.crew_id;
    expect(rpc(publish)).toMatchObject({ ok: true, code: "replayed", crew_id: crew });
    expect(admission(crew, host)).toMatchObject({ shareToken: link });
    expect(admission(crew, undefined, link)).toMatchObject({ capacity: 6, shareToken: null });

    expect(rpc(`read_social_crew_share_card('${crew}')`)).toMatchObject({ capacity: 6, memberCount: 2 });
    const snapshot = (viewer: Person) => projectSocialCrewRead(
      rpc(`read_social_crew_snapshot('${viewer.account}','${viewer.profile}','${crew}')`),
      { accountId: viewer.account, profileId: viewer.profile, handle: viewer.handle },
    );
    const handles = (viewer: Person) => {
      const view = snapshot(viewer);
      return view?.kind === "member" ? view.members.map((member) => member.handle).sort() : null;
    };
    expect(snapshot(host)).toMatchObject({
      kind: "member", occupiedPlaces: 2, inviteGuests: [{ id: guestSeat, name: "Example Guest" }],
    });
    expect(handles(host)).toEqual([host.handle]);

    const preview = snapshot(visitor);
    expect(preview).toMatchObject({ kind: "preview", memberCount: 2 });
    expect(preview).not.toHaveProperty("inviteGuests");
    expect(rpc("list_open_plan_crawls(now(),now()+interval '2 days',50)"))
      .toContainEqual(expect.objectContaining({ crewId: crew, memberCount: 2 }));

    if (linked) {
      expect(settings(host, crew, false, 4)).toMatchObject({ ok: true });
      expect(request(visitor, crew, link)).toMatchObject({ ok: false, code: "requests_closed" });
      expect(rpc(`claim_plan_membership('${plan}','${guestSeat}','${visitor.user}')`)).toBe("claimed");
      expect(snapshot(visitor)).toMatchObject({ kind: "member", viewer: { role: "member" } });
      expect(snapshot(host)).toMatchObject({ occupiedPlaces: 2, inviteGuests: [] });
      expect(handles(host)).toEqual([host.handle, visitor.handle].sort());
      expect(request(visitor, crew, link)).toMatchObject({ ok: false, code: "already_member" });
      return;
    }

    expect(settings(host, crew, true, 4)).toMatchObject({ ok: true });
    const overflow = request(person(), crew, link);
    for (const applicant of [visitor, person()]) {
      const asked = request(applicant, crew, link);
      expect(asked).toMatchObject({ ok: true, code: "requested" });
      expect(decide(host, crew, asked.request_id)).toMatchObject({ ok: true, code: "accepted" });
      expect(snapshot(applicant)).toMatchObject({ kind: "member", inviteGuests: [{ id: guestSeat, name: "Example" }] });
    }
    expect(decide(host, crew, overflow.request_id)).toMatchObject({ ok: false, code: "full" });
    expect(rpc(`read_social_crew_share_card('${crew}')`)).toMatchObject({ capacity: 4, memberCount: 4 });
    expect(rpc(publish)).toMatchObject({ ok: true, code: "replayed" });
    expect(rpc(`read_social_crew_share_card('${crew}')`)).toMatchObject({ capacity: 4, memberCount: 4 });

    db.applyFile(join(migrations, "rollback", `${inviteSeatsMigration}_rollback.sql`));
    try {
      expect(rpc(`read_social_crew_share_card('${crew}')`)).toMatchObject({ capacity: 4, memberCount: 3 });
      expect(admission(crew, host)).toMatchObject({ shareToken: link });
    } finally {
      db.applyFile(join(migrations, `${inviteSeatsMigration}.sql`));
    }
  });

  it("gives a Going guest their place at sign-in with requests closed, and the host can free a reserved place", () => {
    const host = person(), guest = person();
    const { plan, hostSeat } = savedPlan(host);
    const guestSeat = randomUUID(), absentSeat = randomUUID(), leftSeat = randomUUID();
    expect(rsvp(plan, "Example Guest", "going", leftSeat)).toMatchObject({ outcome: "saved" });
    db.sql(`update public.plan_crew_members set user_id='${guest.user}',membership_revoked_at=now() where id='${leftSeat}'`);
    expect(rsvp(plan, "Example Guest", "going", guestSeat)).toMatchObject({ outcome: "saved" });
    expect(rsvp(plan, "Absent Guest", "going", absentSeat)).toMatchObject({ outcome: "saved" });
    const cookieHash = (seat: string) => db.sql(`select token_hash from public.plan_crew_members where id='${seat}'`);
    const guestCookie = cookieHash(guestSeat), absentCookie = cookieHash(absentSeat), leftCookie = cookieHash(leftSeat);
    const seatFor = (hash: string) => db.sql(`select id from public.plan_crew_members
      where plan_id='${plan}' and token_hash='${hash}' and membership_revoked_at is null`) || null;
    const seatHashes = () => db.sql(`select string_agg(id || '=' || token_hash, ',' order by id)
      from public.plan_crew_members where plan_id='${plan}'`);
    const hashesBeforeOpen = seatHashes();
    const crew = rpc(openPlan(host, plan, 4)).crew_id;
    expect(seatHashes()).toBe(hashesBeforeOpen);
    expect(settings(host, crew, false, 4)).toMatchObject({ ok: true });
    const snapshot = (viewer: Person) => rpc(`read_social_crew_snapshot('${viewer.account}','${viewer.profile}','${crew}')`);
    const remove = (actor: Person, seat: string) => rpc(
      `remove_social_crew_member_atomic('${actor.account}','${crew}','${seat}','${randomUUID()}','${digest}')`,
    );
    expect(snapshot(guest)).toMatchObject({ kind: "preview" });

    expect(seatFor(leftCookie)).toBeNull();
    expect(seatFor(hostTokenHash(plan))).toBe(hostSeat);
    expect(seatFor(guestCookie)).toBe(guestSeat);
    expect(rpc(`claim_plan_membership('${plan}','${seatFor(guestCookie)}','${guest.user}')`)).toBe("claimed");
    expect(snapshot(guest)).toMatchObject({ kind: "member" });
    expect(snapshot(host)).toMatchObject({ occupiedPlaces: 3, inviteGuests: [{ id: absentSeat }] });
    expect(db.sql(`select plan_member_id from public.social_crew_members
      where crew_id='${crew}' and social_account_id='${guest.account}'`)).toBe(guestSeat);

    expect(remove(guest, absentSeat)).toEqual(missing);
    expect(seatFor(absentCookie)).toBe(absentSeat);
    expect(remove(host, absentSeat)).toMatchObject({ ok: true, code: "removed", member_id: absentSeat });
    expect(seatFor(absentCookie)).toBeNull();
    expect(snapshot(host)).toMatchObject({ occupiedPlaces: 2, inviteGuests: [] });
    expect(rpc(`read_social_crew_share_card('${crew}')`)).toMatchObject({ capacity: 4, memberCount: 2 });
  });

  it("refuses places below the people already going", () => {
    const host = person();
    const { plan } = savedPlan(host);
    for (const name of ["Ada", "Bea", "Cal", "Dee"]) {
      expect(rsvp(plan, name, "going")).toMatchObject({ outcome: "saved" });
    }
    expect(rpc(openPlan(host, plan, 4))).toEqual({ ok: false, code: "too_many_going", going: 5 });
    expect(db.sql(`select count(*) from public.social_crews where plan_id='${plan}'`)).toBe("0");
    const opened = rpc(openPlan(host, plan, 5));
    expect(opened).toMatchObject({ ok: true, code: "created" });
    expect(rpc(`read_social_crew_share_card('${opened.crew_id}')`)).toMatchObject({ capacity: 5, memberCount: 5 });
    expect(settings(host, opened.crew_id, true, 4)).toEqual({ ok: false, code: "too_many_going", going: 5 });
  });

  it.each(["private", "friends"] as const)("admits a %s link holder into their readable and listed Crew", (visibility) => {
    const host = person(), guest = person();
    const { crew, plan, link } = crawl(host, visibility);
    expect(rpc(`read_social_crew_share_card('${crew}')`)).toBeNull();
    expect(admission(crew)).toBeNull();
    expect(admission(crew, guest)).toBeNull();
    expect(request(guest, crew)).toEqual(missing);
    expect(admission(crew, undefined, link)).toMatchObject({ acceptsRequests: true, shareToken: null });
    const asked = request(guest, crew, link);
    expect(asked).toMatchObject({ ok: true, code: "requested" });
    expect(admission(crew, guest, link)).toMatchObject({ joinRequestState: "pending" });
    expect(queue(guest, crew)).toBeNull();
    expect(rpc(`read_social_crew_snapshot('${guest.account}','${guest.profile}','${crew}')`)).toBeNull();
    expect(rpc(`read_social_crew_member_page('${guest.account}','${guest.profile}',null,null,50)`))
      .toMatchObject({ items: [] });
    expect(queue(host, crew)).toEqual({ items: [{ requestId: asked.request_id, requesterHandle: guest.handle }], hasMore: false });
    expect(decide(guest, crew, asked.request_id)).toEqual(missing);
    expect(decide(host, crew, asked.request_id)).toMatchObject({ ok: true, code: "accepted" });
    const snapshot = rpc(`read_social_crew_snapshot('${guest.account}','${guest.profile}','${crew}')`);
    expect(snapshot).toMatchObject({ kind: "member" });
    expect(projectSocialCrewRead(snapshot, { accountId: guest.account, profileId: guest.profile, handle: guest.handle }))
      .toMatchObject({ kind: "member", visibility });
    expect(rpc(`read_social_crew_member_page('${guest.account}','${guest.profile}',null,null,50)`))
      .toMatchObject({ items: [{ crewId: crew }] });
    expect(db.sql(`select count(*) from public.plan_crew_members where plan_id='${plan}' and user_id='${guest.user}' and status='in'`)).toBe("1");
  });

  it("pages past blocked hosts when all four memberships share a timestamp", () => {
    const guest = person();
    const memberships = Array.from({ length: 4 }, () => {
      const host = person();
      const { crew, link } = crawl(host, "private");
      const asked = request(guest, crew, link);
      const accepted = decide(host, crew, asked.request_id);
      expect(accepted).toMatchObject({ ok: true, code: "accepted" });
      return { host, crew, member: accepted.member_id as string };
    }).sort((a, b) => b.member.localeCompare(a.member));
    const [blocked, blocker, first, last] = memberships;
    if (!blocked || !blocker || !first || !last) throw new Error("Expected four memberships");
    db.sql(`update public.social_crew_members set joined_at='2026-12-01 19:00:00.123456+00'
      where social_account_id='${guest.account}'`);
    rpc(`set_social_block('${guest.profile}','${blocked.host.profile}',true)`);
    rpc(`set_social_block('${blocker.host.profile}','${guest.profile}',true)`);

    const page = (cursor = "null,null") =>
      rpc(`read_social_crew_member_page('${guest.account}','${guest.profile}',${cursor},1)`);
    const start = page();
    expect(start).toMatchObject({
      items: [{ crewId: first.crew }], hasMore: true,
      cursorPosition: { joinedAt: "2026-12-01T19:00:00.123456Z", memberId: first.member },
    });
    const next = `'${start.cursorPosition.joinedAt}','${start.cursorPosition.memberId}'`;
    const end = page(next);
    expect(end).toMatchObject({ items: [{ crewId: last.crew }], hasMore: false, cursorPosition: null });

    const memberPage = "20261224170000_0328_crew_member_page";
    db.applyFile(join(migrations, "rollback", `${memberPage}_rollback.sql`));
    try {
      expect(page()).toEqual(start);
      expect(page(next)).toEqual(end);
    } finally {
      db.applyFile(join(migrations, `${memberPage}.sql`));
    }
  });

  it.each(["block", "remove"])("revokes an accepted Friends guest after %s", (action) => {
    const host = person(), guest = person();
    const { crew, link } = crawl(host, "friends");
    const asked = request(guest, crew, link);
    expect(decide(host, crew, asked.request_id)).toMatchObject({ ok: true, code: "accepted" });
    if (action === "block") {
      db.sql(asServiceRole(`select public.set_social_block('${host.profile}','${guest.profile}',true)`));
    } else {
      const member = db.sql(`select id from public.social_crew_members where crew_id='${crew}' and social_account_id='${guest.account}'`);
      expect(rpc(`remove_social_crew_member_atomic('${host.account}','${crew}','${member}','${randomUUID()}','${digest}')`))
        .toMatchObject({ ok: true, code: "removed" });
    }
    expect(rpc(`read_social_crew_snapshot('${guest.account}','${guest.profile}','${crew}')`)).toBeNull();
    expect(rpc(`read_social_crew_member_page('${guest.account}','${guest.profile}',null,null,50)`))
      .toMatchObject({ items: [] });
    expect(admission(crew, guest, link)).toBeNull();
  });

  it.each(["private", "friends", "open"] as const)("keeps accepted %s guests able to read and leave after a peer block", (visibility) => {
    const host = person(), first = person(), second = person(), applicant = person();
    const { crew, plan, link } = crawl(host, visibility);
    for (const guest of [first, second]) {
      const asked = request(guest, crew, link);
      expect(decide(host, crew, asked.request_id)).toMatchObject({ ok: true, code: "accepted" });
    }
    db.sql(asServiceRole(`select public.set_social_block('${first.profile}','${second.profile}',true)`));
    const state = () => db.sql(`select jsonb_build_object(
      'crew', (select to_jsonb(c) from public.social_crews c where id='${crew}'),
      'members', (select jsonb_agg(m order by id) from public.social_crew_members m where crew_id='${crew}'),
      'seats', (select jsonb_agg(s order by id) from public.plan_crew_members s where plan_id='${plan}'),
      'requests', (select jsonb_agg(r order by id) from public.social_crew_join_requests r where crew_id='${crew}')
    )`);
    const beforeReads = state();
    for (const guest of [first, second]) {
      expect(admission(crew, guest)).toMatchObject({ title: "Friday in Camden" });
      const snapshot = rpc(`read_social_crew_snapshot('${guest.account}','${guest.profile}','${crew}')`);
      expect(snapshot).toMatchObject({ kind: "member" });
      expect(projectSocialCrewRead(snapshot, { accountId: guest.account, profileId: guest.profile, handle: guest.handle }))
        .toMatchObject({ kind: "member" });
      expect(rpc(`read_social_crew_member_page('${guest.account}','${guest.profile}',null,null,50)`))
        .toMatchObject({ items: [{ crewId: crew }] });
      expect(rpc(`filter_open_crawl_ids('${guest.account}',array['${crew}'::uuid])`)).toEqual([]);
    }
    expect(state()).toBe(beforeReads);
    expect(db.sql(`select count(*) from public.social_crew_members where crew_id='${crew}' and state='active'`)).toBe("3");
    expect(db.sql(`select count(*) from public.plan_crew_members where plan_id='${plan}' and status='in'`)).toBe("3");
    db.sql(asServiceRole(`select public.set_social_block('${applicant.profile}','${first.profile}',true)`));
    expect(admission(crew, applicant, link)).toBeNull();
    expect(request(applicant, crew, link)).toEqual(missing);
    for (const guest of [first, second]) {
      expect(rpc(`leave_social_crew_atomic('${guest.account}','${crew}','${randomUUID()}','${digest}')`))
        .toMatchObject({ ok: true, code: "left" });
    }
    expect(db.sql(`select count(*) from public.social_crew_members where crew_id='${crew}' and state='active'`)).toBe("1");
  });

  it.each([
    ["private", "host"], ["private", "guest"],
    ["friends", "host"], ["friends", "guest"],
    ["open", "host"], ["open", "guest"],
  ] as const)("preserves %s crawl admission and leaving when the %s mutes", (visibility, muter) => {
    const host = person(), guest = person(), applicant = person();
    const { crew, link } = crawl(host, visibility);
    const accepted = request(guest, crew, link);
    expect(decide(host, crew, accepted.request_id)).toMatchObject({ ok: true, code: "accepted" });
    for (const person of [guest, applicant]) {
      const [from, to] = muter === "host" ? [host, person] : [person, host];
      db.sql(`insert into public.social_mutes(muter_profile_id,muted_profile_id) values ('${from.profile}','${to.profile}')`);
    }
    expect(admission(crew, guest)).toMatchObject({ title: "Friday in Camden" });
    const snapshot = rpc(`read_social_crew_snapshot('${guest.account}','${guest.profile}','${crew}')`);
    expect(snapshot).toMatchObject({ kind: "member" });
    expect(projectSocialCrewRead(snapshot, { accountId: guest.account, profileId: guest.profile, handle: guest.handle }))
      .toMatchObject({ kind: "member", viewer: { role: "member" } });
    expect(rpc(`read_social_crew_member_page('${guest.account}','${guest.profile}',null,null,50)`))
      .toMatchObject({ items: [{ crewId: crew }] });
    for (const person of [guest, applicant]) {
      expect(rpc(`filter_open_crawl_ids('${person.account}',array['${crew}'::uuid])`))
        .toEqual(visibility === "open" ? [crew] : []);
    }
    expect(admission(crew, applicant, link)).toMatchObject({ acceptsRequests: true });
    const asked = request(applicant, crew, link);
    expect(asked).toMatchObject({ ok: true, code: "requested" });
    expect(queue(host, crew)).toEqual({ items: [{ requestId: asked.request_id, requesterHandle: applicant.handle }], hasMore: false });
    expect(decide(host, crew, asked.request_id)).toMatchObject({ ok: true, code: "accepted" });
    expect(rpc(`leave_social_crew_atomic('${guest.account}','${crew}','${randomUUID()}','${digest}')`))
      .toMatchObject({ ok: true, code: "left" });
  });

  it("checks who can see, request, and approve after a block", () => {
    const host = person(), guest = person();
    const { crew, link } = crawl(host, "open");
    const requested = request(guest, crew);
    expect(requested).toMatchObject({ ok: true, code: "requested" });
    db.sql(asServiceRole(`select public.set_social_block('${host.profile}','${guest.profile}',true)`));
    expect(admission(crew, guest, link)).toBeNull();
    expect(request(guest, crew, link)).toEqual(missing);
    expect(rpc(`filter_open_crawl_ids('${guest.account}',array['${crew}'::uuid])`)).toEqual([]);
    expect(queue(host, crew)).toEqual({ items: [], hasMore: false });
    expect(decide(host, crew, requested.request_id)).toEqual(missing);
  });

  it.each(["pending", "declined"])("keeps a named invitation available with a %s join request", (requestState) => {
    const host = person(), guest = person(), stranger = person();
    const { crew } = crawl(host, "private");
    db.sql(`insert into public.follows(follower_id,followee_id)
      values ('${host.profile}','${guest.profile}'),('${guest.profile}','${host.profile}')`);
    const invite = rpc(`invite_social_crew_member_atomic('${host.account}','${crew}','${guest.profile}','${randomUUID()}','${digest}')`);
    expect(invite).toMatchObject({ ok: true, code: "invited" });
    const ask = (actor: Person) => rpc(`request_social_crew_join_with_invite_atomic('${actor.account}',
      '${crew}','pending','${randomUUID()}','${digest}',null,'${invite.invitation_id}')`);
    expect(ask(stranger)).toEqual(missing);
    const asked = ask(guest);
    expect(asked).toMatchObject({ ok: true, code: "requested" });
    if (requestState === "declined") {
      expect(decide(host, crew, asked.request_id, "declined")).toMatchObject({ ok: true, code: "declined" });
    }
    expect(rpc(`read_crawl_admission('${crew}','${guest.account}',null,'${invite.invitation_id}')`))
      .toMatchObject({ joinRequestState: requestState });
    expect(rpc(`read_social_crew_pending_invitations('${guest.user}')`)).toEqual([
      { crewId: crew, invitationId: invite.invitation_id, title: "Friday in Camden", hostHandle: host.handle },
    ]);
    expect(rpc(`read_social_crew_pending_invitations('${guest.user}','${crew}','${invite.invitation_id}')`))
      .toHaveLength(1);
    expect(rpc(`accept_social_crew_invitation_atomic('${guest.account}','${crew}','${invite.invitation_id}','accepted','${randomUUID()}','${digest}')`))
      .toMatchObject({ ok: true, code: "accepted" });
    expect(rpc(`read_social_crew_pending_invitations('${guest.user}')`)).toEqual([]);
    expect(queue(host, crew)).toEqual({ items: [], hasMore: false });
    expect(rpc(`read_social_crew_snapshot('${guest.account}','${guest.profile}','${crew}')`))
      .toMatchObject({ kind: "member" });
  });

  it.each(["accepted", "declined"])("lists a private invitation only for its named recipient until it is %s", (decision) => {
    const host = person(), guest = person(), stranger = person();
    const { crew } = crawl(host, "private");
    db.sql(`insert into public.follows(follower_id,followee_id)
      values ('${host.profile}','${guest.profile}'),('${guest.profile}','${host.profile}')`);
    const invite = rpc(`invite_social_crew_member_atomic('${host.account}','${crew}','${guest.profile}','${randomUUID()}','${digest}')`);
    const invitationId = invite.invitation_id;
    const inbox = (person: Person) => rpc(`read_social_crew_pending_invitations('${person.user}')`);
    expect(inbox(guest)).toEqual([{ crewId: crew, invitationId, title: "Friday in Camden", hostHandle: host.handle }]);
    expect(inbox(host)).toEqual([]);
    expect(inbox(stranger)).toEqual([]);
    expect(rpc(`read_social_crew_pending_invitations('${guest.user}','${crew}','${randomUUID()}')`)).toEqual([]);
    expect(rpc(`accept_social_crew_invitation_atomic('${guest.account}','${crew}','${invitationId}','${decision}','${randomUUID()}','${digest}')`))
      .toMatchObject({ ok: true, code: decision });
    expect(inbox(guest)).toEqual([]);
  });

  it("denies browser access to the invitation inbox and preserves invitations on rollback", async () => {
    const host = person(), guest = person();
    const { crew } = crawl(host, "private");
    db.sql(`insert into public.follows(follower_id,followee_id)
      values ('${host.profile}','${guest.profile}'),('${guest.profile}','${host.profile}')`);
    const invite = rpc(`invite_social_crew_member_atomic('${host.account}','${crew}','${guest.profile}','${randomUUID()}','${digest}')`);
    for (const role of ["anon", "authenticated"] as const) {
      const result = await db.attempt(asBrowserRole(role, role === "authenticated" ? guest.user : null,
        `select public.read_social_crew_pending_invitations('${guest.user}')`));
      expect(result.ok).toBe(false);
      expect(result.said).toContain("permission denied");
    }
    db.applyFile(join(migrations, "rollback", `${invitationInboxMigration}_rollback.sql`));
    try {
      expect(db.sql("select to_regprocedure('public.read_social_crew_pending_invitations(uuid,uuid,uuid)') is null")).toBe("t");
      expect(db.sql(`select state from public.social_crew_invitations where id='${invite.invitation_id}'`)).toBe("pending");
    } finally {
      db.applyFile(join(migrations, `${invitationInboxMigration}.sql`));
    }
  });

  it("pauses new requests, keeps earlier ones, and enforces host capacity when approving", () => {
    const host = person(), guest = person(), queued = person(), declined = person(), waiting = person();
    const { crew, publish } = crawl(host, "open");
    const initial = [guest, queued, declined, waiting, person()].map((person) => request(person, crew).request_id);
    expect(settings(guest, crew, false, 5)).toEqual(missing);
    expect(settings(host, crew, false, 5)).toMatchObject({ ok: true, code: "updated" });
    expect(rpc(publish)).toMatchObject({ ok: true, code: "replayed" });
    expect(admission(crew)).toMatchObject({ acceptsRequests: false, capacity: 5 });
    expect(request(person(), crew)).toMatchObject({ ok: false, code: "requests_closed" });
    expect(decide(host, crew, initial[2], "declined")).toMatchObject({ ok: true, code: "declined" });
    expect(admission(crew, declined)).toMatchObject({ joinRequestState: "declined" });
    expect(settings(host, crew, false, 4)).toMatchObject({ ok: true });
    for (const index of [0, 1, 3]) expect(decide(host, crew, initial[index])).toMatchObject({ ok: true });
    expect(decide(host, crew, initial[4])).toMatchObject({ ok: false, code: "full" });
    const member = db.sql(`select id from public.social_crew_members where crew_id='${crew}' and social_account_id='${guest.account}'`);
    expect(rpc(`remove_social_crew_member_atomic('${host.account}','${crew}','${member}','${randomUUID()}','${digest}')`))
      .toMatchObject({ ok: true, code: "removed" });
    expect(request(guest, crew)).toEqual(missing);
    expect(decide(host, crew, initial[4])).toMatchObject({ ok: true });
  });

  it("denies browser access to join reads, controls and the queue, and restores earlier authority on rollback", async () => {
    const host = person(), guest = person();
    const { crew, link } = crawl(host, "private");
    for (const role of ["anon", "authenticated"] as const) {
      const sub = role === "authenticated" ? host.user : null;
      for (const statement of [
        `select public.read_crawl_admission('${crew}','${host.account}','${link}',null)`,
        `select public.request_social_crew_join_with_invite_atomic('${guest.account}','${crew}','pending','${randomUUID()}','${digest}','${link}',null)`,
        `select public.update_crawl_admission_atomic('${host.account}','${crew}',false,4,1,'${randomUUID()}','${digest}')`,
        `select public.filter_open_crawl_ids('${guest.account}',array['${crew}'::uuid])`,
        `select public.read_social_crew_join_requests('${host.account}','${host.profile}','${crew}')`,
        `update public.social_crews set accepts_join_requests=false where id='${crew}'`,
      ]) {
        const result = await db.attempt(asBrowserRole(role, sub, statement));
        expect(result.ok).toBe(false);
        expect(result.said).toContain("permission denied");
      }
    }
    const friends = crawl(host, "friends");
    const asked = request(guest, friends.crew, friends.link);
    expect(decide(host, friends.crew, asked.request_id)).toMatchObject({ ok: true, code: "accepted" });
    db.applyFile(join(migrations, "rollback", `${migration}_rollback.sql`));
    try {
      expect(rpc(`read_social_crew_snapshot('${guest.account}','${guest.profile}','${friends.crew}')`)).toBeNull();
      expect(rpc(`read_social_crew_member_page('${guest.account}','${guest.profile}',null,null,50)`))
        .toMatchObject({ items: [] });
      expect(queue(host, crew)).toBeNull();
      expect(rpc(`request_social_crew_join_atomic('${guest.account}','${crew}','pending','${randomUUID()}','${digest}')`)).toEqual(missing);
    } finally {
      db.applyFile(join(migrations, `${migration}.sql`));
    }
    expect(admission(crew, guest, link)).toMatchObject({ acceptsRequests: true });
    expect(rpc(`read_social_crew_snapshot('${guest.account}','${guest.profile}','${friends.crew}')`))
      .toMatchObject({ kind: "member" });
    expect(rpc(`read_social_crew_member_page('${guest.account}','${guest.profile}',null,null,50)`))
      .toMatchObject({ items: [{ crewId: friends.crew }] });
  });
});
