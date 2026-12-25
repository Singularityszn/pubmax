import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  postgresSkipReason,
  startPostgres,
  type PostgresSession,
} from "./helpers/postgres";

const skipReason = postgresSkipReason();

const ROOT = process.cwd();
const MIGRATIONS = join(ROOT, "supabase/migrations");
const FORWARD_NAME = "20260806235944_0075_social_crews.sql";
const FORWARD = join(MIGRATIONS, FORWARD_NAME);
const SESSION_FIXTURE = join(ROOT, "scripts/rls/session-fixture.sql");
const PREREQUISITES = readdirSync(MIGRATIONS)
  .filter((name) => name.endsWith(".sql") && name < FORWARD_NAME)
  .sort()
  .map((name) => join(MIGRATIONS, name));

/**
 * Each statement of a race runs in its own psql process, so a fixed sleep
 * cannot order them on a loaded host. The first session takes an advisory
 * lock after its first call; the second waits for that lock, or for the first
 * session's committed effect, before it makes its own call.
 */
function afterFirstCall(key: number, committed: string): string {
  return `do $first_call$
       begin
         while not exists (
           select 1 from pg_catalog.pg_locks
           where locktype = 'advisory' and classid = 0 and objid = ${key}
             and objsubid = 1 and granted and pid <> pg_catalog.pg_backend_pid()
         ) and not exists (${committed}) loop
           perform pg_catalog.pg_sleep(0.01);
         end loop;
       end
       $first_call$;`;
}

const ALICE_PROFILE = "11111111-1111-4111-8111-111111111111";
const BOB_PROFILE = "22222222-2222-4222-8222-222222222222";
const CAROL_PROFILE = "33333333-3333-4333-8333-333333333333";
const ALICE_USER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const BOB_USER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const CAROL_USER = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const ALICE_ACCOUNT = "a1111111-1111-4111-8111-111111111111";
const BOB_ACCOUNT = "b2222222-2222-4222-8222-222222222222";
const CAROL_ACCOUNT = "c3333333-3333-4333-8333-333333333333";
const PLAN = "44444444-4444-4444-8444-444444444444";
const OTHER_PLAN = "01010101-aaaa-4aaa-8aaa-010101010101";
const OTHER_CREW = "02020202-aaaa-4aaa-8aaa-020202020202";
const OTHER_PLAN_MEMBER = "03030303-aaaa-4aaa-8aaa-030303030303";
const OTHER_CREW_MEMBER = "04040404-aaaa-4aaa-8aaa-040404040404";
const HOST_MEMBER = "55555555-5555-4555-8555-555555555555";
const HOST_TOKEN_HASH = "1".repeat(64);
const LEGACY_GUEST = "66666666-6666-4666-8666-666666666666";
const LEGACY_GUEST_HASH = "2".repeat(64);
const LEGACY_INVITE = "77777777-7777-4777-8777-777777777777";
const LEGACY_INVITE_HASH = "3".repeat(64);
const LEGACY_CONSTRAINT = "81818181-8181-4181-8181-818181818181";
const LEGACY_PROPOSAL = "82828282-8282-4282-8282-828282828282";
const LEGACY_VOTE = "83838383-8383-4383-8383-838383838383";
const LEGACY_VIBE_VOTE = "84848484-8484-4484-8484-848484848484";
const DIGEST_A = "a".repeat(64);
const DIGEST_B = "b".repeat(64);

function json(value: string): Record<string, unknown> {
  return JSON.parse(value) as Record<string, unknown>;
}

function callCreate(digest = DIGEST_A, key = "create-crew-key-0001"): string {
  return `select public.create_social_crew_atomic(
    '${ALICE_ACCOUNT}','${PLAN}','${HOST_TOKEN_HASH}','friends','${key}','${digest}'
  )`;
}

let database: PostgresSession | null = null;
let crewId = "";

beforeAll(async () => {
  if (!existsSync(FORWARD)) throw new Error(`Missing migration: ${FORWARD}`);
  database = await startPostgres({ label: "social-crews" });
  database.applyFile(SESSION_FIXTURE);
  for (const migration of PREREQUISITES) database.applyFile(migration);
  database.sql(`
    insert into auth.users(id) values ('${ALICE_USER}'),('${BOB_USER}'),('${CAROL_USER}');
    insert into public.profiles(id,user_id,handle) values
      ('${ALICE_PROFILE}','${ALICE_USER}','alice'),
      ('${BOB_PROFILE}','${BOB_USER}','bob'),
      ('${CAROL_PROFILE}','${CAROL_USER}','carol');
    insert into public.private_social_accounts(id,clerk_user_id,supabase_user_id,profile_id) values
      ('${ALICE_ACCOUNT}','clerk-alice','${ALICE_USER}','${ALICE_PROFILE}'),
      ('${BOB_ACCOUNT}','clerk-bob','${BOB_USER}','${BOB_PROFILE}'),
      ('${CAROL_ACCOUNT}','clerk-carol','${CAROL_USER}','${CAROL_PROFILE}');
    insert into public.follows(follower_id,followee_id) values
      ('${ALICE_PROFILE}','${BOB_PROFILE}'),('${BOB_PROFILE}','${ALICE_PROFILE}');
    insert into public.plans(id,title,start_time,status,owner_user_id) values
      ('${PLAN}','Social night',now()+interval '1 day','ready','${ALICE_USER}');
    insert into public.plan_stops(plan_id,venue_id,venue_name,position)
      values('${PLAN}','venue-one','Venue One',0);
    insert into public.plan_crew_members(id,plan_id,name,token_hash,status,joined_at,updated_at,can_collaborate,user_id)
      values
      ('${HOST_MEMBER}','${PLAN}','Alice','${HOST_TOKEN_HASH}','in',now()-interval '2 minutes',now(),true,'${ALICE_USER}'),
      ('${LEGACY_GUEST}','${PLAN}','Legacy guest','${LEGACY_GUEST_HASH}','in',now()-interval '1 minute',now(),true,null);
    insert into public.plan_invites(id,plan_id,created_by_member_id,token_hash,idempotency_key,created_at,expires_at)
      values('${LEGACY_INVITE}','${PLAN}','${HOST_MEMBER}','${LEGACY_INVITE_HASH}','legacy-invite',now(),now()+interval '1 day');
    insert into public.plan_constraints(id,plan_id,member_id,kind,value,priority,idempotency_key,created_at)
      values('${LEGACY_CONSTRAINT}','${PLAN}','${HOST_MEMBER}','budget','Under twenty pounds','required','legacy-constraint',now());
    insert into public.plan_route_proposals(
      id,plan_id,proposed_by_member_id,expected_route_revision,stops,reason,
      resolved_constraint_ids,unresolved_constraint_ids,status,idempotency_key,created_at
    ) values(
      '${LEGACY_PROPOSAL}','${PLAN}','${HOST_MEMBER}',1,
      '[{"venueId":"venue-one","venueName":"Venue One","position":0}]'::jsonb,
      'Legacy proposal','[]'::jsonb,'["${LEGACY_CONSTRAINT}"]'::jsonb,'pending','legacy-proposal',now()
    );
    insert into public.plan_votes(id,plan_id,proposal_id,member_id,value,idempotency_key,created_at)
      values('${LEGACY_VOTE}','${PLAN}','${LEGACY_PROPOSAL}','${HOST_MEMBER}','approve','legacy-vote',now());
    insert into public.plan_vote_requests(plan_id,member_id,idempotency_key,vote_id,value,created_at)
      values('${PLAN}','${HOST_MEMBER}','legacy-vote','${LEGACY_VOTE}','approve',now());
    insert into public.plan_vibe_votes(id,plan_id,member_id,vibe,idempotency_key,created_at,updated_at)
      values('${LEGACY_VIBE_VOTE}','${PLAN}','${HOST_MEMBER}','quiet','legacy-vibe',now(),now());
    insert into public.plan_vibe_vote_requests(plan_id,member_id,idempotency_key,vibe,created_at)
      values('${PLAN}','${HOST_MEMBER}','legacy-vibe','quiet',now());
  `);
  database.applyFile(FORWARD);
}, 300_000);

afterAll(async () => database?.stop());

describe.skipIf(skipReason !== null)("Social Crew migration foundation", () => {
  it("creates service-only RLS tables, bindings, constraints, and revoked RPCs", () => {
    const db = database!;
    expect(db.sql(`select string_agg(relname,',' order by relname) from pg_class
      where relnamespace='public'::regnamespace and relname in (
        'social_crews','social_crew_members','social_crew_invitations',
        'social_crew_join_requests','private_social_crew_write_receipts')`))
      .toBe("private_social_crew_write_receipts,social_crew_invitations,social_crew_join_requests,social_crew_members,social_crews");
    expect(db.sql("select social_owner_account_id is null from public.plans where id='" + PLAN + "'"))
      .toBe("t");
    expect(db.sql("select bool_and(relrowsecurity) from pg_class where relname like '%social_crew%' and relkind='r'"))
      .toBe("t");
    expect(db.sql("select has_table_privilege('authenticated','public.social_crews','select')"))
      .toBe("f");
    expect(db.sql("select has_table_privilege('service_role','public.social_crews','select')"))
      .toBe("t");
    expect(db.sql("select has_function_privilege('authenticated','public.create_social_crew_atomic(uuid,uuid,text,text,text,text)','execute')"))
      .toBe("f");
    expect(db.sql("select has_function_privilege('authenticated','public.update_legacy_plan_status_context_atomic(uuid,text,text,jsonb)','execute')"))
      .toBe("f");
    expect(db.sql("select has_function_privilege('service_role','public.update_legacy_plan_status_context_atomic(uuid,text,text,jsonb)','execute')"))
      .toBe("t");
    expect(db.sql("select has_function_privilege('authenticated','public.accept_social_crew_invitation_atomic(uuid,uuid,uuid,text,text,text)','execute')"))
      .toBe("f");
    expect(db.sql("select has_function_privilege('service_role','public.accept_social_crew_invitation_atomic(uuid,uuid,uuid,text,text,text)','execute')"))
      .toBe("t");
    expect(db.sql("select has_function_privilege('authenticated','public.revoke_social_crew_invitation_atomic(uuid,uuid,uuid,text,text)','execute')"))
      .toBe("f");
    expect(db.sql("select has_function_privilege('service_role','public.revoke_social_crew_invitation_atomic(uuid,uuid,uuid,text,text)','execute')"))
      .toBe("t");
    expect(db.sql("select has_function_privilege('authenticated','public.decide_social_crew_join_request_atomic(uuid,uuid,uuid,text,text,text)','execute')"))
      .toBe("f");
    expect(db.sql("select has_function_privilege('service_role','public.decide_social_crew_join_request_atomic(uuid,uuid,uuid,text,text,text)','execute')"))
      .toBe("t");
    expect(db.sql("select has_function_privilege('authenticated','public.read_social_crew_snapshot(uuid,uuid,uuid)','execute')"))
      .toBe("f");
    expect(db.sql("select has_function_privilege('service_role','public.read_social_crew_snapshot(uuid,uuid,uuid)','execute')"))
      .toBe("t");
    expect(db.sql("select has_function_privilege('authenticated','public.read_social_crew_member_page(uuid,uuid,timestamptz,uuid,integer)','execute')"))
      .toBe("f");
    expect(db.sql("select has_function_privilege('service_role','public.read_social_crew_member_page(uuid,uuid,timestamptz,uuid,integer)','execute')"))
      .toBe("t");
    expect(db.sql("select to_regprocedure('public.accept_social_crew_invitation_atomic(uuid,uuid,text,text,text)') is null"))
      .toBe("t");
    expect(db.sql("select has_function_privilege('service_role','public._0075_join_plan_idempotent_atomic(uuid,uuid,text,text,timestamptz,boolean,text,text)','execute')"))
      .toBe("f");
    expect(db.sql("select proconfig::text from pg_proc where oid='public.create_social_crew_atomic(uuid,uuid,text,text,text,text)'::regprocedure"))
      .toContain("search_path=");
    expect(db.sql(`select string_agg(l.lanname || '|' || p.provolatile::text || '|' || p.prosecdef::text || '|' ||
        (p.proconfig @> array['search_path=""'])::text, E'\\n' order by p.proname)
      from pg_proc p join pg_language l on l.oid=p.prolang
      where p.oid in (
        'public.read_social_crew_snapshot(uuid,uuid,uuid)'::regprocedure,
        'public.read_social_crew_member_page(uuid,uuid,timestamptz,uuid,integer)'::regprocedure
      )`)).toBe("sql|s|true|true\nsql|s|true|true");
    expect(db.sql(`select bool_and(
        prosrc ~ '^\\s*with\\s'
        and regexp_count(prosrc,';')=1
        and prosrc !~* '(to_jsonb|row_to_json)'
      ) from pg_proc where oid in (
        'public.read_social_crew_snapshot(uuid,uuid,uuid)'::regprocedure,
        'public.read_social_crew_member_page(uuid,uuid,timestamptz,uuid,integer)'::regprocedure
      )`)).toBe("t");
    expect(db.sql(`select position(
        'read_social_crew_snapshot' in pg_get_functiondef(
          'public.read_social_crew_member_page(uuid,uuid,timestamptz,uuid,integer)'::regprocedure
        )
      )`)).toBe("0");
  });

  it("preserves PostgREST argument names on every fenced legacy RPC", () => {
    const db = database!;
    expect(db.sql(`with pairs(wrapper_name,backup_name) as (values
        ('join_plan_atomic','_0075_join_plan_atomic'),
        ('join_plan_idempotent_atomic','_0075_join_plan_idempotent_atomic'),
        ('redeem_plan_invite_atomic','_0075_redeem_plan_invite_atomic'),
        ('redeem_plan_invite_idempotent_atomic','_0075_redeem_plan_invite_idempotent_atomic'),
        ('upgrade_plan_member_invite_atomic','_0075_upgrade_plan_member_invite_atomic'),
        ('replace_plan_route_atomic','_0075_replace_plan_route_atomic'),
        ('add_plan_action_idempotent_atomic','_0075_add_plan_action_idempotent_atomic'),
        ('complete_plan_atomic','_0075_complete_plan_atomic_8'),
        ('complete_plan_atomic','_0075_complete_plan_atomic_9'),
        ('record_plan_vote_atomic','_0075_record_plan_vote_atomic'),
        ('record_plan_vibe_vote_atomic','_0075_record_plan_vibe_vote_atomic'),
        ('decide_plan_route_proposal_atomic','_0075_decide_plan_route_proposal_atomic'),
        ('create_plan_recap_atomic','_0075_create_plan_recap_atomic')
      )
      select count(*)
      from pairs
      join pg_proc backup on backup.proname=pairs.backup_name
      join pg_namespace backup_namespace on backup_namespace.oid=backup.pronamespace
        and backup_namespace.nspname='public'
      join pg_proc wrapper on wrapper.proname=pairs.wrapper_name
        and wrapper.proargtypes=backup.proargtypes
      join pg_namespace wrapper_namespace on wrapper_namespace.oid=wrapper.pronamespace
        and wrapper_namespace.nspname='public'
      where wrapper.proargnames is distinct from backup.proargnames`)).toBe("0");
  });

  it("resolves reciprocal follows and lets either-direction blocks override them", () => {
    const db = database!;
    expect(db.sql(`select public.social_relationship_between_profiles('${ALICE_PROFILE}','${BOB_PROFILE}')`)).toBe("mutual");
    expect(db.sql(`select public.social_relationship_between_profiles('${ALICE_PROFILE}','${CAROL_PROFILE}')`)).toBe("not_mutual");
    db.sql(`insert into public.social_blocks(blocker_profile_id,blocked_profile_id) values('${BOB_PROFILE}','${ALICE_PROFILE}')`);
    expect(db.sql(`select public.social_relationship_between_profiles('${ALICE_PROFILE}','${BOB_PROFILE}')`)).toBe("blocked");
    db.sql(`delete from public.social_blocks where blocker_profile_id='${BOB_PROFILE}' and blocked_profile_id='${ALICE_PROFILE}'`);
  });

  it("binds a host once, revokes legacy invites, rotates every capability, and replays exactly", () => {
    const db = database!;
    const created = json(db.sql(callCreate()));
    const replayed = json(db.sql(callCreate()));
    crewId = String(created.crew_id);

    expect(created).toMatchObject({ ok: true, code: "created" });
    expect(replayed).toEqual({ ...created, code: "replayed" });
    expect(db.sql(`select social_owner_account_id from public.plans where id='${PLAN}'`)).toBe(ALICE_ACCOUNT);
    expect(db.sql(`select count(*) from public.social_crew_members where crew_id='${crewId}' and state='active' and role='owner'`)).toBe("1");
    expect(db.sql(`select revoked_at is not null from public.plan_invites where id='${LEGACY_INVITE}'`)).toBe("t");
    expect(db.sql(`select count(*) from public.plan_crew_members where plan_id='${PLAN}' and token_hash in ('${HOST_TOKEN_HASH}','${LEGACY_GUEST_HASH}')`)).toBe("0");
    expect(db.sql("select count(*) from public.follows")).toBe("2");
    expect(json(db.sql(callCreate(DIGEST_B)))).toEqual({ ok: false, code: "idempotency_conflict" });
  });

  it("binds nested invitation and Join Request mutations to the named parent Crew", () => {
    const db = database!;
    const acceptInvitation = "05050505-aaaa-4aaa-8aaa-050505050505";
    const declineInvitation = "06060606-aaaa-4aaa-8aaa-060606060606";
    const revokeInvitation = "07070707-aaaa-4aaa-8aaa-070707070707";
    const joinRequest = "08080808-aaaa-4aaa-8aaa-080808080808";
    db.sql(`
      insert into public.follows(follower_id,followee_id) values
        ('${ALICE_PROFILE}','${CAROL_PROFILE}'),('${CAROL_PROFILE}','${ALICE_PROFILE}')
        on conflict do nothing;
      insert into public.plans(id,title,start_time,status,social_owner_account_id)
        values('${OTHER_PLAN}','Other Crew',now()+interval '1 day','ready','${ALICE_ACCOUNT}');
      insert into public.plan_crew_members(
        id,plan_id,name,token_hash,status,joined_at,updated_at,can_collaborate,social_account_id
      ) values(
        '${OTHER_PLAN_MEMBER}','${OTHER_PLAN}','Alice','${"0123456789abcdef".repeat(4)}','in',now(),now(),true,'${ALICE_ACCOUNT}'
      );
      insert into public.social_crews(id,plan_id,owner_account_id,visibility)
        values('${OTHER_CREW}','${OTHER_PLAN}','${ALICE_ACCOUNT}','private');
      insert into public.social_crew_members(
        id,crew_id,social_account_id,plan_member_id,role,state
      ) values(
        '${OTHER_CREW_MEMBER}','${OTHER_CREW}','${ALICE_ACCOUNT}','${OTHER_PLAN_MEMBER}','owner','active'
      );
      insert into public.social_crew_invitations(
        id,crew_id,target_account_id,invited_by_member_id,expires_at
      ) values(
        '${acceptInvitation}','${OTHER_CREW}','${CAROL_ACCOUNT}','${OTHER_CREW_MEMBER}',now()+interval '1 day'
      );
    `);

    expect(json(db.sql(`select public.accept_social_crew_invitation_atomic(
      '${CAROL_ACCOUNT}','${crewId}','${acceptInvitation}','accepted','parent-accept-bad1','${DIGEST_A}'
    )`))).toEqual({ ok: false, code: "not_found" });
    expect(db.sql(`select state from public.social_crew_invitations where id='${acceptInvitation}'`))
      .toBe("pending");
    expect(json(db.sql(`select public.accept_social_crew_invitation_atomic(
      '${CAROL_ACCOUNT}','${OTHER_CREW}','${acceptInvitation}','accepted','parent-accept-good','${DIGEST_A}'
    )`))).toMatchObject({ ok: true, code: "accepted" });
    expect(json(db.sql(`select public.accept_social_crew_invitation_atomic(
      '${CAROL_ACCOUNT}','${crewId}','${acceptInvitation}','accepted','parent-accept-good','${DIGEST_B}'
    )`))).toEqual({ ok: false, code: "not_found" });

    db.sql(`insert into public.social_crew_invitations(
      id,crew_id,target_account_id,invited_by_member_id,expires_at
    ) values('${declineInvitation}','${OTHER_CREW}','${BOB_ACCOUNT}','${OTHER_CREW_MEMBER}',now()+interval '1 day')`);
    expect(json(db.sql(`select public.accept_social_crew_invitation_atomic(
      '${BOB_ACCOUNT}','${crewId}','${declineInvitation}','declined','parent-decline-bad','${DIGEST_A}'
    )`))).toEqual({ ok: false, code: "not_found" });
    expect(json(db.sql(`select public.accept_social_crew_invitation_atomic(
      '${BOB_ACCOUNT}','${OTHER_CREW}','${declineInvitation}','declined','parent-decline-ok1','${DIGEST_A}'
    )`))).toEqual({ ok: true, code: "declined" });

    db.sql(`insert into public.social_crew_invitations(
      id,crew_id,target_account_id,invited_by_member_id,expires_at
    ) values('${revokeInvitation}','${OTHER_CREW}','${BOB_ACCOUNT}','${OTHER_CREW_MEMBER}',now()+interval '1 day')`);
    expect(json(db.sql(`select public.revoke_social_crew_invitation_atomic(
      '${ALICE_ACCOUNT}','${crewId}','${revokeInvitation}','parent-revoke-bad1','${DIGEST_A}'
    )`))).toEqual({ ok: false, code: "not_found" });
    expect(json(db.sql(`select public.revoke_social_crew_invitation_atomic(
      '${ALICE_ACCOUNT}','${OTHER_CREW}','${revokeInvitation}','parent-revoke-good','${DIGEST_A}'
    )`))).toMatchObject({ ok: true, code: "revoked" });

    db.sql(`insert into public.social_crew_join_requests(
      id,crew_id,requester_account_id,expires_at
    ) values('${joinRequest}','${OTHER_CREW}','${BOB_ACCOUNT}',now()+interval '1 day')`);
    expect(json(db.sql(`select public.decide_social_crew_join_request_atomic(
      '${ALICE_ACCOUNT}','${crewId}','${joinRequest}','declined','parent-join-bad01','${DIGEST_A}'
    )`))).toEqual({ ok: false, code: "not_found" });
    expect(json(db.sql(`select public.decide_social_crew_join_request_atomic(
      '${ALICE_ACCOUNT}','${OTHER_CREW}','${joinRequest}','declined','parent-join-good1','${DIGEST_A}'
    )`))).toEqual({ ok: true, code: "declined" });
  });

  it("rejects every direct legacy collaboration table mutation after conversion", () => {
    const db = database!;
    const inserts = new Map<string, string>([
      ["plan_invites", `insert into public.plan_invites(id,plan_id,created_by_member_id,token_hash,idempotency_key,created_at,expires_at)
        values(gen_random_uuid(),'${PLAN}','${HOST_MEMBER}','${"9".repeat(64)}','blocked-invite',now(),now()+interval '1 hour')`],
      ["plan_constraints", `insert into public.plan_constraints(id,plan_id,member_id,kind,value,priority,idempotency_key,created_at)
        values(gen_random_uuid(),'${PLAN}','${HOST_MEMBER}','budget','Blocked','required','blocked-constraint',now())`],
      ["plan_route_proposals", `insert into public.plan_route_proposals(id,plan_id,proposed_by_member_id,expected_route_revision,stops,reason,resolved_constraint_ids,unresolved_constraint_ids,status,idempotency_key,created_at)
        values(gen_random_uuid(),'${PLAN}','${HOST_MEMBER}',1,'[]'::jsonb,'Blocked','[]'::jsonb,'[]'::jsonb,'pending','blocked-proposal',now())`],
      ["plan_votes", `insert into public.plan_votes(id,plan_id,proposal_id,member_id,value,idempotency_key,created_at)
        values(gen_random_uuid(),'${PLAN}','${LEGACY_PROPOSAL}','${HOST_MEMBER}','reject','blocked-vote',now())`],
      ["plan_vote_requests", `insert into public.plan_vote_requests(plan_id,member_id,idempotency_key,vote_id,value,created_at)
        values('${PLAN}','${HOST_MEMBER}','blocked-vote-request','${LEGACY_VOTE}','approve',now())`],
      ["plan_vibe_votes", `insert into public.plan_vibe_votes(id,plan_id,member_id,vibe,idempotency_key,created_at,updated_at)
        values(gen_random_uuid(),'${PLAN}','${LEGACY_GUEST}','quiet','blocked-vibe',now(),now())`],
      ["plan_vibe_vote_requests", `insert into public.plan_vibe_vote_requests(plan_id,member_id,idempotency_key,vibe,created_at)
        values('${PLAN}','${LEGACY_GUEST}','blocked-vibe-request','quiet',now())`],
    ]);

    for (const [table, insert] of inserts) {
      expect(() => db.sql(`begin; set local role service_role; ${insert}; commit`), `${table} INSERT`)
        .toThrow(/permission denied/);
      expect(() => db.sql(`begin; set local role service_role; update public.${table} set plan_id=plan_id where plan_id='${PLAN}'; commit`), `${table} UPDATE`)
        .toThrow(/permission denied/);
      expect(() => db.sql(`begin; set local role service_role; delete from public.${table} where plan_id='${PLAN}'; commit`), `${table} DELETE`)
        .toThrow(/permission denied/);
    }
  });

  it("linearizes an atomic legacy revoke before conversion without an inverted lock order", async () => {
    const db = database!;
    const plan = "86868686-8686-4686-8686-868686868680";
    const host = "86868686-8686-4686-8686-868686868681";
    const invite = "86868686-8686-4686-8686-868686868682";
    const token = "3".repeat(64);
    db.sql(`
      insert into public.plans(id,title,start_time,status) values('${plan}','RPC race',now()+interval '1 day','ready');
      insert into public.plan_crew_members(id,plan_id,name,token_hash,status,joined_at,updated_at,can_collaborate)
        values('${host}','${plan}','Alice','${token}','in',now(),now(),true);
      insert into public.plan_invites(id,plan_id,created_by_member_id,token_hash,idempotency_key,created_at,expires_at)
        values('${invite}','${plan}','${host}','${"2".repeat(64)}','rpc-race-invite',now(),now()+interval '1 hour')
    `);

    const results = await db.concurrentResults([
      `begin;
       set local deadlock_timeout='50ms';
       set local statement_timeout='10s';
       select public.revoke_plan_invite_atomic('${plan}','${invite}',now());
       select pg_catalog.pg_advisory_xact_lock(7531104::bigint);
       select pg_sleep(0.5);
       commit;`,
      `begin;
       set local deadlock_timeout='50ms';
       set local statement_timeout='10s';
       ${afterFirstCall(7531104, `select 1 from public.plan_invites where id='${invite}' and revoked_at is not null`)}
       select public.create_social_crew_atomic('${ALICE_ACCOUNT}','${plan}','${token}','private','rpc-race-key-0001','${DIGEST_A}');
       commit;`,
    ]);

    expect(results[0]).toContain('"code": "revoked"');
    expect(results[1]).toContain('"code": "created"');
    expect(db.sql(`select revoked_at is not null from public.plan_invites where id='${invite}'`)).toBe("t");
  });

  it("makes all old Plan mutation families absent after conversion", () => {
    const db = database!;
    const unboundPlan = "88888888-8888-4888-8888-888888888888";
    db.sql(`insert into public.plans(id,title,start_time,status) values('${unboundPlan}','Legacy night',now()+interval '1 day','ready')`);
    db.sql(`insert into public.plan_crew_members(id,plan_id,name,token_hash,status,joined_at,updated_at,can_collaborate)
      values(gen_random_uuid(),'${unboundPlan}','Host','${"7".repeat(64)}','in',now(),now(),true)`);
    const unboundHost = db.sql(`select id from public.plan_crew_members where plan_id='${unboundPlan}' order by joined_at,id limit 1`);
    const unboundInvite = "91919191-9191-4191-8191-919191919191";
    const consumedInvite = "92929292-9292-4292-8292-929292929292";
    const unboundConstraint = "93939393-9393-4393-8393-939393939393";
    const unboundProposal = "94949494-9494-4494-8494-949494949494";
    const unboundVote = "95959595-9595-4595-8595-959595959595";
    expect(json(db.sql(`select public.create_plan_invite_atomic(
      '${unboundPlan}','${unboundInvite}','${unboundHost}','invite-hash-one','invite-create-key',now(),now()+interval '1 hour'
    )`))).toMatchObject({ code: "created", row: { id: unboundInvite } });
    expect(json(db.sql(`select public.revoke_plan_invite_atomic('${unboundPlan}','${unboundInvite}',now())`)))
      .toMatchObject({ code: "revoked", row: { id: unboundInvite } });
    expect(json(db.sql(`select public.create_plan_invite_atomic(
      '${unboundPlan}','${consumedInvite}','${unboundHost}','invite-hash-two','invite-consume-key',now(),now()+interval '1 hour'
    )`))).toMatchObject({ code: "created", row: { id: consumedInvite } });
    expect(json(db.sql(`select public.consume_plan_invite_atomic('${unboundPlan}','invite-hash-two',now())`)))
      .toMatchObject({ code: "consumed", row: { id: consumedInvite } });
    expect(json(db.sql(`select public.add_plan_constraint_atomic(
      '${unboundPlan}','${unboundConstraint}','${unboundHost}','budget','Under twenty pounds','required','constraint-create-key',now()
    )`))).toMatchObject({ code: "created", row: { id: unboundConstraint } });
    expect(json(db.sql(`select public.create_plan_route_proposal_atomic(
      '${unboundPlan}','${unboundProposal}','${unboundHost}',1,'[]'::jsonb,'Keep it close','[]'::jsonb,
      '["${unboundConstraint}"]'::jsonb,'proposal-create-key',now()
    )`))).toMatchObject({ code: "created", row: { id: unboundProposal } });
    expect(json(db.sql(`select public.record_plan_vote_atomic(
      '${unboundPlan}','${unboundProposal}','${unboundHost}','approve','proposal-vote-key','${unboundVote}',now()
    )`))).toMatchObject({
      id: unboundVote,
      plan_id: unboundPlan,
      proposal_id: unboundProposal,
      member_id: unboundHost,
      value: "approve",
    });
    expect(json(db.sql(`select public.resolve_plan_constraint_atomic(
      '${unboundPlan}','${unboundConstraint}','${unboundHost}',
      '{"proposalId":"${unboundProposal}","routeRevision":1,"sources":[]}'::jsonb,'constraint-resolve-key',now()
    )`))).toMatchObject({ code: "resolved", row: { id: unboundConstraint } });
    expect(db.sql(`select public.decide_plan_route_proposal_atomic(
      '${unboundPlan}','${unboundProposal}','${"7".repeat(64)}','rejected','proposal-decision-key',now()
    )`)).toBe("decided");
    expect(db.sql(`select public.join_plan_idempotent_atomic('${unboundPlan}',gen_random_uuid(),'Guest','${"8".repeat(64)}',now(),false,'${"9".repeat(64)}','${"0".repeat(64)}')`)).toBe("joined");
    expect(json(db.sql(`select public.create_plan_invite_atomic(
      '${PLAN}',gen_random_uuid(),'${HOST_MEMBER}','blocked-hash','blocked-create-key',now(),now()+interval '1 hour'
    )`))).toEqual({ code: "not_found" });
    expect(json(db.sql(`select public.revoke_plan_invite_atomic('${PLAN}','${LEGACY_INVITE}',now())`))).toEqual({ code: "not_found" });
    expect(json(db.sql(`select public.consume_plan_invite_atomic('${PLAN}','${LEGACY_INVITE_HASH}',now())`))).toEqual({ code: "not_found" });
    expect(json(db.sql(`select public.add_plan_constraint_atomic(
      '${PLAN}',gen_random_uuid(),'${HOST_MEMBER}','budget','Blocked','required','blocked-constraint-key',now()
    )`))).toEqual({ code: "not_found" });
    expect(json(db.sql(`select public.resolve_plan_constraint_atomic(
      '${PLAN}','${LEGACY_CONSTRAINT}','${HOST_MEMBER}','{}'::jsonb,'blocked-resolve-key',now()
    )`))).toEqual({ code: "not_found" });
    expect(json(db.sql(`select public.create_plan_route_proposal_atomic(
      '${PLAN}',gen_random_uuid(),'${HOST_MEMBER}',1,'[]'::jsonb,'Blocked','[]'::jsonb,'[]'::jsonb,'blocked-proposal-key',now()
    )`))).toEqual({ code: "not_found" });
    expect(db.sql(`select public.join_plan_atomic('${PLAN}',gen_random_uuid(),'Mallory','${"4".repeat(64)}',now(),false)`)).toBe("f");
    expect(db.sql(`select public.join_plan_idempotent_atomic('${PLAN}',gen_random_uuid(),'Mallory','${"4".repeat(64)}',now(),false,'${"5".repeat(64)}','${"6".repeat(64)}')`)).toBe("not_found");
    expect(db.sql(`select public.redeem_plan_invite_atomic('${PLAN}','${LEGACY_INVITE_HASH}',gen_random_uuid(),'Mallory','${"4".repeat(64)}',now())`)).toBe("not_found");
    expect(db.sql(`select public.redeem_plan_invite_idempotent_atomic('${PLAN}','${LEGACY_INVITE_HASH}',gen_random_uuid(),'Mallory','${"4".repeat(64)}',now(),'${"5".repeat(64)}','${"6".repeat(64)}')`)).toBe("not_found");
    expect(db.sql(`select public.upgrade_plan_member_invite_atomic('${PLAN}','${LEGACY_INVITE_HASH}','${HOST_TOKEN_HASH}',now())`)).toBe("not_found");
    expect(db.sql(`select public.replace_plan_route_atomic('${PLAN}','${HOST_TOKEN_HASH}',1,'[]'::jsonb,null,false)`)).toBe("not_found");
    expect(db.sql(`select public.update_legacy_plan_status_context_atomic('${PLAN}','${HOST_TOKEN_HASH}','active',null)`)).toBe("not_found");
    expect(db.sql(`select public.add_plan_action_idempotent_atomic('${PLAN}','${HOST_TOKEN_HASH}',gen_random_uuid(),'arrived',0,'${"5".repeat(64)}','${"6".repeat(64)}',now())`)).toBe("not_found");
    expect(db.sql(`select public.complete_plan_atomic('${PLAN}','${HOST_TOKEN_HASH}',1,gen_random_uuid(),gen_random_uuid(),'get_home',null,now())`)).toBe("not_found");
    expect(db.sql(`select public.complete_plan_atomic('${PLAN}','${HOST_TOKEN_HASH}',1,gen_random_uuid(),gen_random_uuid(),'get_home',null,'{"kind":"get_home","optionId":"tube","evidenceSnapshot":{}}'::jsonb,now())`)).toBe("not_found");
    expect(db.sql(`select public.record_plan_vote_atomic('${PLAN}',gen_random_uuid(),'${HOST_MEMBER}','approve','vote-key',gen_random_uuid(),now())`)).toBe('{"code": "not_found"}');
    expect(db.sql(`select public.record_plan_vibe_vote_atomic('${PLAN}','${HOST_MEMBER}','quiet','vibe-key',gen_random_uuid(),now())`)).toBe('{"code": "not_found"}');
    expect(db.sql(`select public.decide_plan_route_proposal_atomic('${PLAN}',gen_random_uuid(),'${HOST_TOKEN_HASH}','rejected','decision-key',now())`)).toBe("not_found");
    const completion = "18181818-1818-4181-8181-181818181818";
    db.sql(`insert into public.plan_completions(id,plan_id,ending,actor_member_id,route_revision,route_snapshot,completed_at)
      values('${completion}','${PLAN}','get_home','${HOST_MEMBER}',1,'[{"venueId":"venue-one","venueName":"Venue One","position":0}]'::jsonb,now())`);
    expect(db.sql(`select public.create_plan_recap_atomic(
      '${ALICE_USER}','${completion}','Bound recap',(select completed_at from public.plan_completions where id='${completion}'),
      '[{"venueId":"venue-one","caption":"Done","position":0}]'::jsonb
    )`)).toBe("");
  });

  it("lets an owner revoke a pending targeted invitation", () => {
    const db = database!;
    db.sql(`insert into public.follows(follower_id,followee_id) values
      ('${ALICE_PROFILE}','${CAROL_PROFILE}'),('${CAROL_PROFILE}','${ALICE_PROFILE}')
      on conflict do nothing`);
    const invited = json(db.sql(`select public.invite_social_crew_member_atomic(
      '${ALICE_ACCOUNT}','${crewId}','${CAROL_PROFILE}','invite-carol-key-01','${DIGEST_A}'
    )`));
    const invitation = String(invited.invitation_id);

    expect(json(db.sql(`select public.revoke_social_crew_invitation_atomic(
      '${ALICE_ACCOUNT}','${crewId}','${invitation}','revoke-carol-key-1','${DIGEST_A}'
    )`))).toMatchObject({ ok: true, code: "revoked" });
    expect(db.sql(`select state from public.social_crew_invitations where id='${invitation}'`)).toBe("revoked");
  });
});
