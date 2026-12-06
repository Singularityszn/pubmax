// Migration 0306, proved against a real PostgreSQL 16 holding every migration
// before it.
//
// One synthetic account has a row in every table that names a person
// (`__tests__/fixtures/accountFullDeletionSeed.sql`). A second account stays.
//
//   BEFORE 0306: deleting the account keeps its profile, its follows, its
//                posts and the words of its messages.
//   AFTER  0306: every row is copied into deleted_account_records first. Personal
//                rows are gone. Prices and reports stay under a pseudonym.
//                Moderation and audit rows stay without the person. Shared rows
//                stay with the content removed. Nothing else in the database
//                names the account. Browser roles read neither new table.
//   ROLLBACK:    deletion tombstones the profile again, and the forward file
//                re-applies.

import { readdirSync } from "node:fs";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { splitRoundTab } from "@/lib/splitRoundTab";

import {
  asBrowserRole,
  asServiceRole,
  postgresSkipReason,
  startPostgres,
  type PostgresSession,
} from "./helpers/postgres";

const skipReason = postgresSkipReason();

const ROOT = process.cwd();
const MIGRATIONS = join(ROOT, "supabase/migrations");
const FORWARD_NAME = "20261205170000_0306_account_full_deletion.sql";
const FORWARD = join(MIGRATIONS, FORWARD_NAME);
const ROLLBACK = join(MIGRATIONS, "rollback/20261205170000_0306_account_full_deletion_rollback.sql");
const SESSION_FIXTURE = join(ROOT, "scripts/rls/session-fixture.sql");
const SEED = join(ROOT, "__tests__/fixtures/accountFullDeletionSeed.sql");
const PREREQUISITES = readdirSync(MIGRATIONS)
  .filter((name) => name.endsWith(".sql") && name < FORWARD_NAME)
  .sort()
  .map((name) => join(MIGRATIONS, name));

const LEAVER_USER = "a0000000-0000-4000-8000-000000000001";
const LEAVER_PROFILE = "a0000000-0000-4000-8000-000000000002";
const LEAVER_SOCIAL = "e0000000-0000-4000-8000-000000000001";
const STAYER_USER = "b0000000-0000-4000-8000-000000000001";
const STAYER_PROFILE = "b0000000-0000-4000-8000-000000000002";
const DELETE_LEAVER = `delete from auth.users where id = '${LEAVER_USER}'`;
const NAMES_LEAVER = `(${LEAVER_USER}|${LEAVER_PROFILE}|${LEAVER_SOCIAL}|leaver305)`;

/** Rows that leave with the account: copied, then gone from the live table. */
const DELETED: readonly string[] = [
  "adult_self_assertions", "check_ins", "conversation_deletions", "crawl_stories",
  "diary_entries", "external_social_accounts", "follows", "league_members",
  "message_notification_claims", "message_notification_mutes",
  "message_notification_preferences", "message_poll_votes", "message_push_subscriptions",
  "nearby_visits", "night_memories", "night_moment_consents", "night_moments",
  "night_profiles", "night_stories", "night_story_contributors",
  "night_story_publish_proposals", "notifications", "pint_drop_with_tags",
  "plan_account_join_requests", "plan_push_owners", "plan_push_session_generations",
  "price_alert_claims", "price_alert_preferences", "price_trust_credits",
  "private_account_identities", "private_social_crew_write_receipts",
  "profile_cover_photos", "profile_handle_aliases",
  "profiles", "pub_list_night_drafts", "pub_pal_tool_turns", "pub_pal_voice_grants",
  "pub_pal_voice_usage", "pub_pals", "pub_presence", "pubmax_private.account_password_set",
  "pubmax_private.founding_member_renumber_0190", "pubmax_private.price_point_writes",
  "regular_night_report_still_on", "saved_list_follows", "saved_lists", "saved_pubs",
  "social_blocks", "social_cheers", "social_comments", "social_crew_attendance",
  "social_crew_removal_corrections", "social_crew_see_again_pairs", "social_mutes",
  "social_notifications", "social_oauth_states", "social_post_create_requests",
  "social_post_extra_photos", "social_post_media", "social_post_media_uploads",
  "social_post_remove_requests", "social_post_reviews", "social_post_tag_proposals",
  "social_post_videos", "social_posts", "social_pub_rankings", "social_quotes",
  "social_reposts", "social_saves", "social_stories", "social_story_activity",
  "social_video_uploads", "step_out_nudge_prefs", "table_requests", "venue_corrections",
  "venue_photos", "venue_submission_files", "venue_submissions", "wanteds",
];

/** Rows that stay, each still present by id, without the person on it. */
const KEPT: ReadonlyArray<readonly [table: string, id: string]> = [
  ["pint_drops", "d0000000-0000-4000-8000-000000000020"],
  ["private_social_staff_roles", "f0000000-0000-4000-8000-000000000002"],
  ["pint_drops", "d0000000-0000-4000-8000-000000000021"],
  ["structured_visit_reports", "d0000000-0000-4000-8000-000000000023"],
  ["weather_recommendations", "d0000000-0000-4000-8000-000000000024"],
  ["community_prices", "d0000000-0000-4000-8000-000000000025"],
  ["venue_occupancy_reports", "d0000000-0000-4000-8000-000000000026"],
  ["regular_night_reports", "d0000000-0000-4000-8000-000000000027"],
  ["social_content_reports", "d0000000-0000-4000-8000-000000000060"],
  ["social_content_reports", "d0000000-0000-4000-8000-000000000061"],
];

/** Tables whose live rows may still carry the account's handle or social account id, and why. */
const ALLOWED_MENTIONS: Readonly<Record<string, string>> = {
  "public.retired_handles": "the reserved handles",
  "public.conversations": "a thread with others keeps its participants; the app shows a deleted user",
  "public.conversation_members": "the seat ends; the row keeps who sat there",
  "public.messages": "removed messages keep their sender handle; a reported one keeps its words",
  "public.rounds": "shared money: the name becomes a deleted user in the app",
  "public.round_members": "shared money",
  "public.round_spends": "shared money",
  "public.plan_crew_members": "the revoked seat still names the suspended Social account",
  "public.social_crew_members": "the crew release sweep ends the seat",
  "public.private_social_accounts": "suspended, kept to stop a banned person rejoining",
  "public.private_social_account_audit": "anti-abuse audit",
  "public.social_account_moderation_audit": "anti-abuse audit",
  "public.profile_cover_illegal_evidence": "illegal-content evidence",
  "public.social_post_media_lifecycle_events": "moderation evidence",
};

describe.skipIf(skipReason)("0306: deleting an account deletes the profile and everything on it", () => {
  let pg: PostgresSession;

  const scalar = (statement: string) => pg.sql(statement);
  const count = (statement: string) => Number(pg.sql(statement));
  /** Runs statements in one transaction that is rolled back, answering the last. */
  const inRolledBackTransaction = (statements: readonly string[]) =>
    pg
      .run(["-q", "-t", "-A", "-c", "begin", ...statements.flatMap((s) => ["-c", s]), "-c", "rollback"])
      .split("\n")
      .filter(Boolean);

  beforeAll(async () => {
    pg = await startPostgres({ label: "account-full-deletion-0306" });
    pg.applyFile(SESSION_FIXTURE);
    for (const file of PREREQUISITES) pg.applyFile(file);
    pg.applyFile(SEED);
  }, 600_000);

  afterAll(async () => {
    await pg?.stop();
  });

  it("before 0306, the deleted account keeps its profile, follows, posts and message words", () => {
    const [profile, follows, posts, words] = inRolledBackTransaction([
      DELETE_LEAVER,
      `select count(*) from public.profiles where id = '${LEAVER_PROFILE}'`,
      `select count(*) from public.follows where follower_id = '${LEAVER_PROFILE}' or followee_id = '${LEAVER_PROFILE}'`,
      `select count(*) from public.social_posts where author_profile_id = '${LEAVER_PROFILE}'`,
      `select count(*) from public.messages where body = 'hello from lee'`,
    ]);
    expect([profile, follows, posts, words]).toEqual(["1", "2", "2", "1"]);
  });

  describe("after 0306", () => {
    beforeAll(() => {
      pg.applyFile(FORWARD);
      pg.sql(DELETE_LEAVER);
    });

    const archived = (table: string, category?: string) =>
      count(
        `select count(*) from public.deleted_account_records
          where account_user_id = '${LEAVER_USER}' and source_table = '${table}'
          ${category ? `and category = '${category}'` : ""}`,
      );
    const fixtureKeys: Readonly<Record<string, string>> = {
      message_push_subscriptions: "endpoint_hash = repeat('b', 64)",
      plan_push_owners: "token_hash = repeat('c', 64)",
      plan_push_session_generations: "token_hash = repeat('c', 64) and session_id = 'd0000000-0000-4000-8000-000000000001'",
      social_oauth_states: "nonce_hash = repeat('a', 64)",
      plan_account_join_requests: "plan_id = 'd0000000-0000-4000-8000-000000000082' and key_hash = repeat('6', 64)",
    };
    const stillLive = (table: string) =>
      count(
        `select count(*) from public.deleted_account_records r
          where r.account_user_id = '${LEAVER_USER}' and r.source_table = '${table}'
            and r.row_data::text ~ '${NAMES_LEAVER}'
            and exists (select 1 from ${table.includes(".") ? table : `public.${table}`} x
              where not exists (
                select 1 from pg_catalog.pg_index i
                join pg_catalog.pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
                where i.indrelid = '${table.includes(".") ? table : `public.${table}`}'::regclass and i.indisprimary
                  and (pg_catalog.to_jsonb(x)->a.attname) is distinct from (r.row_data->a.attname)
              ))`,
      );

    it.each(DELETED)("%s: the row is copied, then gone", (table) => {
      expect(archived(table)).toBeGreaterThan(0);
      expect(fixtureKeys[table] ? count(`select count(*) from public.${table} where ${fixtureKeys[table]}`) : stillLive(table)).toBe(0);
    });

    it.each(KEPT)("%s %s: the row stays, copied, without the person", (table, id) => {
      expect(archived(table)).toBeGreaterThan(0);
      const row = scalar(`select pg_catalog.to_jsonb(x)::text from public.${table} x where x.id = '${id}'`);
      expect(row).not.toBe("");
      expect(row).not.toMatch(new RegExp(NAMES_LEAVER));
    });

    it("prices keep one pseudonym per account, which can never be claimed", () => {
      const handles = scalar(
        `select string_agg(distinct handle, ',') from public.pint_drops
          where id in ('d0000000-0000-4000-8000-000000000020', 'd0000000-0000-4000-8000-000000000021')`,
      );
      expect(handles).toMatch(/^x[0-9a-f]{20}$/);
      expect(scalar(`select actor from public.community_prices where id = 'd0000000-0000-4000-8000-000000000025'`))
        .toBe(`retired:${handles}`);
      expect(count(`select count(*) from public.pint_drops where author_retired_at is not null and handle = '${handles}'`))
        .toBe(3);
      expect(count(`select count(*) from public.retired_handles where handle in ('leaver305', 'oldleaver305', '${handles}')`))
        .toBe(3);
    });

    it("a renamed account deletes cleanly when its old and new handles share a contribution key", () => {
      const alias = scalar(`select handle from public.pint_drops where id = 'd0000000-0000-4000-8000-000000000020'`);
      expect(scalar(`select string_agg(rating::int::text, ',') from public.venue_ratings where venue_id = 'venue-1' and handle = '${alias}'`)).toBe("4");
      expect(scalar(`select string_agg(rating::int::text, ',') from public.drink_ratings where drink_ref = 'drink-1' and handle = '${alias}'`)).toBe("4");
      expect(scalar(`select string_agg(reason, ',') from public.weather_recommendations where venue_id = 'venue-1' and condition = 'warm' and contributor_handle = '${alias}'`)).toBe("great garden");
      expect(count(`select count(*) from public.deleted_account_records where source_table = 'weather_recommendations' and source_id = 'd0000000-0000-4000-8000-00000000002a'`)).toBe(1);
      const drops = scalar(`select string_agg(handle, ',' order by created_at desc) from public.pint_drops where id in ('d0000000-0000-4000-8000-00000000002c', 'd0000000-0000-4000-8000-00000000002d')`).split(",");
      expect(drops).toHaveLength(2);
      expect(drops[0]).toBe(alias);
      expect(drops[1]).toMatch(/^x[0-9a-f]{20}$/);
      expect(drops[1]).not.toBe(alias);
      const visits = scalar(`select string_agg(handle, ',') from public.structured_visit_reports where id in ('d0000000-0000-4000-8000-000000000023', 'd0000000-0000-4000-8000-00000000002b')`).split(",");
      expect(new Set(visits).size).toBe(2);
      expect(count(`select count(*) from public.retired_handles where handle = any(string_to_array('${[...drops, ...visits].join(",")}', ','))`)).toBe(new Set([...drops, ...visits]).size);
    });

    it("the crew release finds an account deleted under 0306, and not an unbound legacy account", () => {
      expect(inRolledBackTransaction([
        `select public.release_departed_social_crew_places(20)`,
        `select state from public.social_crew_members where social_account_id = '${LEAVER_SOCIAL}'`,
      ])).toEqual([JSON.stringify({ ok: true, crews: 1, released: 1 }).replace(/,/g, ", ").replace(/:/g, ": "), "left"]);
      expect(inRolledBackTransaction([
        `update public.private_social_accounts set supabase_user_id = null where id = 'e0000000-0000-4000-8000-000000000002'`,
        `update public.social_crew_members set state = 'left', ended_at = now() where social_account_id = '${LEAVER_SOCIAL}'`,
        `select public.release_departed_social_crew_places(20)->>'crews'`,
      ])).toEqual(["0"]);
    });

    it("a crew write by the deleted account is refused", async () => {
      const write = await pg.attempt(`select public._social_crew_finish_write('${LEAVER_SOCIAL}', 'op', 'late-key', 'digest', '{"ok":true}'::jsonb)`);
      expect(write.ok).toBe(false);
      expect(write.said).toMatch(/the account was deleted/);
    });

    it("anonymizes shared Round actors without changing the spend", () => {
      const alias = scalar(`select handle from public.pint_drops where id = 'd0000000-0000-4000-8000-000000000020'`);
      const spend = 'd0000000-0000-4000-8000-0000000000b3';
      const actor = `profile:${LEAVER_PROFILE}`;
      expect(scalar(`select promotion_actor || ':' || total_pence from public.round_spends where id = '${spend}'`)).toBe(`retired:${alias}:1200`);
      expect(scalar(`select actor from public.round_price_line_charges where spend_id = '${spend}' and line_index = 0`)).toBe(`retired:${alias}`);
      expect(count(`select count(*) from public.round_spends where promotion_actor = '${actor}'`)).toBe(0);
      expect(count(`select count(*) from public.round_price_line_charges where actor = '${actor}'`)).toBe(0);
      expect(scalar(`select row_data->>'promotion_actor' from public.deleted_account_records where source_table = 'round_spends' and source_id = '${spend}'`)).toBe(actor);
      expect(JSON.parse(scalar(`select row_data from public.deleted_account_records where source_table = 'round_price_line_charges' and row_data->>'spend_id' = '${spend}'`))).toEqual({ spend_id: spend, line_index: 0, actor });
    });

    it("price lanes, moderation and audit rows are filed under their categories", () => {
      expect(archived("pint_drops", "kept_contribution")).toBe(4);
      expect(archived("social_content_reports", "moderation_evidence")).toBe(2);
      expect(archived("social_post_edit_audit", "moderation_evidence")).toBe(2);
      expect(archived("private_social_accounts", "abuse_audit")).toBe(1);
      expect(archived("profiles", "account_record")).toBe(1);
      expect(archived("messages", "shared_content")).toBe(3);
    });

    it("the copy leaves credentials out", () => {
      const copies = scalar(
        `select string_agg(row_data::text, ' ') from public.deleted_account_records
          where account_user_id = '${LEAVER_USER}'`,
      );
      expect(copies).not.toMatch(/push-token-secret|plan-push-secret|secret-verifier|nudge-token|alert-token/);
    });

    it("their messages read as removed; a reported message keeps its words for review", () => {
      const rows = scalar(
        `select string_agg(id::text || '=' || body || ':' || coalesce(attachment_kind, '-') || ':' || (unsent_at is not null)::text
                           || ':' || coalesce(sender_user_id::text, '-'), ' ' order by id)
           from public.messages where id in ('d0000000-0000-4000-8000-0000000000a2', 'd0000000-0000-4000-8000-0000000000a4', 'd0000000-0000-4000-8000-0000000000a6')`,
      );
      expect(rows).toBe(
        [
          "d0000000-0000-4000-8000-0000000000a2=:-:true:-",
          "d0000000-0000-4000-8000-0000000000a4=:-:true:-",
          "d0000000-0000-4000-8000-0000000000a6=reported words:-:true:-",
        ].join(" "),
      );
      expect(scalar(`select body from public.messages where id = 'd0000000-0000-4000-8000-0000000000a3'`)).toBe("hello back");
      expect(count(`select count(*) from public.conversation_members where handle = 'leaver305' and left_at is null`)).toBe(0);
    });

    it("shared identities use a separate reserved marker", () => {
      const marker = scalar(`select sender_handle from public.messages where id = 'd0000000-0000-4000-8000-0000000000a2'`);
      expect(marker).toMatch(/^x[0-9a-f]{20}$/);
      expect(marker).not.toBe(scalar(`select handle from public.pint_drops where id = 'd0000000-0000-4000-8000-000000000020'`));
      expect(count(`select count(*) from public.retired_handles where handle = '${marker}'`)).toBe(1);
      for (const [table, column] of [["messages", "sender_handle"], ["conversations", "handle_a"], ["conversations", "handle_b"], ["conversations", "created_by_handle"], ["conversation_members", "handle"], ["rounds", "created_by_handle"], ["round_members", "handle"], ["round_stops", "added_by_handle"], ["round_spends", "payer_handle"], ["round_spends", "recorded_by_handle"]]) {
        expect(count(`select count(*) from public.${table} where lower(${column}) in ('leaver305', 'oldleaver305')`)).toBe(0);
      }
      expect(count(`select count(*) from public.conversations where kind = 'direct' and handle_a < handle_b and (handle_a = '${marker}' or handle_b = '${marker}')`)).toBe(1);
    });

    it("preserves other members and archives cleared shared text", () => {
      expect(count(`select count(*) from public.conversations where id = 'd0000000-0000-4000-8000-0000000000a1' and title is null`)).toBe(1);
      expect(count(`select count(*) from public.conversation_members where conversation_id = 'd0000000-0000-4000-8000-0000000000a1' and handle like 'x%'`)).toBe(1);
      expect(count(`select count(*) from public.rounds where id = 'd0000000-0000-4000-8000-0000000000b0' and title = ''`)).toBe(1);
      expect(scalar(`select row_data->>'title' from public.deleted_account_records where source_table = 'rounds' and source_id = 'd0000000-0000-4000-8000-0000000000b0'`)).toBe('Round');
      // The leaver joined under two handles, so two member rows stay, each with its own marker.
      expect(count(`select count(distinct handle) from public.round_members where round_id = 'd0000000-0000-4000-8000-0000000000b0' and handle like 'x%'`)).toBe(2);
      const members = JSON.parse(scalar(`select json_agg(json_build_object('handle', handle, 'joinedAt', joined_at)) from public.round_members where round_id = 'd0000000-0000-4000-8000-0000000000b0'`));
      const spends = JSON.parse(scalar(`select json_agg(json_build_object('id', id, 'payerHandle', payer_handle, 'recordedAt', recorded_at, 'totalPence', total_pence)) from public.round_spends where round_id = 'd0000000-0000-4000-8000-0000000000b0'`));
      expect(splitRoundTab(members, spends)?.people.find(({ handle }) => handle === 'stayer305')?.sharePence).toBe(400);
      expect(count(`select count(*) from public.round_members where round_id = 'd0000000-0000-4000-8000-0000000000b0' and handle like 'x%' and departed_at is not null`)).toBe(2);
      expect(count(`select count(*) from public.round_members where round_id = 'd0000000-0000-4000-8000-0000000000b0' and handle = 'stayer305' and departed_at is null`)).toBe(1);
      expect(count(`select count(distinct case when handle_a = 'stayer305' then handle_b else handle_a end) from public.conversations where id in ('d0000000-0000-4000-8000-0000000000a0', 'd0000000-0000-4000-8000-0000000000a7')`)).toBe(2);
      expect(count(`select count(*) from public.plan_constraints where id = 'd0000000-0000-4000-8000-0000000000c0'`)).toBe(0);
      expect(count(`select count(*) from public.plan_constraints where id = 'd0000000-0000-4000-8000-0000000000c3' and value = 'stayer constraint' and resolution_evidence is null`)).toBe(1);
      expect(JSON.parse(scalar(`select row_data from public.deleted_account_records where source_table = 'plan_constraints' and source_id = 'd0000000-0000-4000-8000-0000000000c3'`))).toEqual({ id: 'd0000000-0000-4000-8000-0000000000c3', resolution_evidence: { note: 'private evidence' } });
      expect(JSON.parse(scalar(`select row_data - 'id' from public.deleted_account_records where source_table = 'kitchen_reports' and row_data->>'confirmed_by' = '${LEAVER_USER}'`))).toEqual({ confirmed_by: LEAVER_USER });
      expect(count(`select count(*) from public.plan_route_proposals where id = 'd0000000-0000-4000-8000-0000000000c1'`)).toBe(0);
      expect(count(`select count(*) from public.plan_votes where id = 'd0000000-0000-4000-8000-0000000000c2'`)).toBe(0);
      expect(count(`select count(*) from public.deleted_account_records where source_table = 'plan_votes' and source_id = 'd0000000-0000-4000-8000-0000000000c2'`)).toBe(0);
      expect(scalar(`select row_data->>'value' from public.deleted_account_records where source_table = 'plan_constraints' and source_id = 'd0000000-0000-4000-8000-0000000000c0'`)).toBe('private constraint');
      expect(scalar(`select row_data->>'reason' from public.deleted_account_records where source_table = 'plan_route_proposals' and source_id = 'd0000000-0000-4000-8000-0000000000c1'`)).toBe('private reason');
      expect(scalar(`select row_data->'stops'->0->>'venueName' from public.deleted_account_records where source_table = 'plan_route_proposals' and source_id = 'd0000000-0000-4000-8000-0000000000c1'`)).toBe('private stop');
      expect(scalar(`select row_data->>'title' from public.deleted_account_records where source_table = 'conversations' and source_id = 'd0000000-0000-4000-8000-0000000000a1'`)).toBe('Crew');
    });

    it("archives and deletes an owned Round with no other member", () => {
      const id = 'd0000000-0000-4000-8000-0000000000b1';
      for (const table of ['rounds', 'round_members', 'round_stops', 'round_spends']) {
        expect(count(`select count(*) from public.${table} where ${table === 'rounds' ? 'id' : 'round_id'} = '${id}'`)).toBe(0);
        expect(count(`select count(*) from public.deleted_account_records where source_table = '${table}' and (source_id = '${id}' or row_data->>'round_id' = '${id}')`)).toBeGreaterThan(0);
      }
      expect(count(`select count(*) from public.round_price_line_charges where spend_id = 'd0000000-0000-4000-8000-0000000000b2'`)).toBe(0);
      expect(count(`select count(*) from public.deleted_account_records where source_table = 'round_price_line_charges' and row_data->>'spend_id' = 'd0000000-0000-4000-8000-0000000000b2'`)).toBe(1);
    });

    it("lets a remaining member accept a proposal after their companion leaves", () => {
      expect(inRolledBackTransaction([`select public.decide_plan_route_proposal_atomic('d0000000-0000-4000-8000-000000000080', 'd0000000-0000-4000-8000-0000000000c4', repeat('2', 64), 'accepted', 'accept-stayer', now())`])).toEqual(['decided']);
    });

    it("a shared plan stays with a deleted-user seat; a plan they ran alone is gone", () => {
      expect(count(`select count(*) from public.plans where id = 'd0000000-0000-4000-8000-000000000081'`)).toBe(0);
      expect(scalar(`select title from public.plans where id = 'd0000000-0000-4000-8000-000000000080'`)).toBe("Deleted user");
      expect(count(`select count(*) from public.plans where id = 'd0000000-0000-4000-8000-000000000080' and night_context is null`)).toBe(1);
      expect(count(`select count(*) from public.plan_crew_members where id = 'd0000000-0000-4000-8000-000000000084'`)).toBe(1);
      expect(count(`select count(*) from public.deleted_account_records where source_table = 'plan_crew_members' and source_id = 'd0000000-0000-4000-8000-000000000084'`)).toBe(0);
      expect(count(`select count(*) from public.plan_stops where plan_id = 'd0000000-0000-4000-8000-000000000080'`)).toBe(1);
      expect(scalar(`select row_data->>'title' from public.deleted_account_records where source_table = 'plans' and source_id = 'd0000000-0000-4000-8000-000000000080'`)).toBe("Shared plan");
      expect(scalar(`select title from public.plans where id = 'd0000000-0000-4000-8000-000000000082'`)).toBe("Their plan");
      expect(scalar(`select coalesce(owner_user_id::text, '-') from public.plans where id = 'd0000000-0000-4000-8000-000000000080'`))
        .toBe("-");
      expect(
        scalar(
          `select string_agg(name || ':' || coalesce(user_id::text, '-') || ':' || (membership_revoked_at is not null)::text
                             || ':' || coalesce(usual_drink, '-'), ' ' order by id)
             from public.plan_crew_members
            where id in ('d0000000-0000-4000-8000-000000000083', 'd0000000-0000-4000-8000-000000000087')`,
        ),
      ).toBe("Deleted user:-:true:- Deleted user:-:true:-");
    });

    it("a shared league passes to the next member; a league they had alone is gone", () => {
      expect(scalar(`select owner_user_id from public.leagues where id = 'd0000000-0000-4000-8000-000000000070'`)).toBe(STAYER_USER);
      expect(count(`select count(*) from public.leagues where id = 'd0000000-0000-4000-8000-000000000071'`)).toBe(0);
    });

    it("the person who stays keeps their profile, post, comment and plan", () => {
      expect(count(`select count(*) from public.profiles where id = '${STAYER_PROFILE}' and display_name = 'Sam Stayer'`)).toBe(1);
      expect(count(`select count(*) from public.social_posts where id = 'd0000000-0000-4000-8000-000000000043' and status = 'visible'`)).toBe(1);
      expect(count(`select count(*) from public.social_comments where id = 'd0000000-0000-4000-8000-000000000051'`)).toBe(1);
      expect(count(`select count(*) from public.plans where id = 'd0000000-0000-4000-8000-000000000082'`)).toBe(1);
    });

    it("no other live row in the database names the account", () => {
      const mentions = pg
        .run([
          "-q", "-t", "-A", "-c",
          `select n.nspname || '.' || c.relname
             from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace
            where c.relkind = 'r' and n.nspname in ('public', 'pubmax_private')
              and c.relname <> 'deleted_account_records'
              and (xpath('/row/n/text()', query_to_xml(format(
                     'select count(*) as n from %I.%I x where x::text ~ %L', n.nspname, c.relname, '${NAMES_LEAVER}'),
                     false, false, '')))[1]::text::int > 0
            order by 1`,
        ])
        .split("\n")
        .filter(Boolean);
      expect(mentions.filter((table) => !(table in ALLOWED_MENTIONS))).toEqual([]);
    });

    it("browser roles read neither table, and the service role only reads them", async () => {
      for (const table of ["deleted_account_records", "retired_handles"]) {
        for (const role of ["anon", "authenticated"] as const) {
          const read = await pg.attempt(asBrowserRole(role, role === "anon" ? null : STAYER_USER, `select count(*) from public.${table}`));
          expect(read.ok).toBe(false);
        }
        expect(count(asServiceRole(`select count(*) from public.${table}`))).toBeGreaterThan(0);
        const write = await pg.attempt(asServiceRole(`delete from public.${table}`));
        expect(write.ok).toBe(false);
      }
    });

    it("moves the ledger into the archive in its own shape, then drops it", () => {
      expect(scalar(`select to_regclass('public.account_retention_ledger') is null`)).toBe("t");
      const shape = (account: string, key: string) =>
        scalar(`select row_data ->> '${key}' from public.deleted_account_records
          where source_table = 'account_retention_ledger' and account_user_id = '${account}'`);
      expect(shape("f0000000-0000-4000-8000-000000000001", "retired_handle")).toBe("gone_before_0306");
      expect(shape(LEAVER_USER, "retired_display_name")).toBe("Lee Leaver");
    });

    it("tells the service role, and nobody else, who left a Story", async () => {
      const read = `select string_agg(account_user_id::text || '/' || coalesce(retired_display_name, '') || '/'
          || array_to_string(retired_handles, '+'), ',' order by account_user_id)
        from public.read_story_departures('d0000000-0000-4000-8000-000000000012')`;
      const departed = scalar(asServiceRole(read));
      expect(departed).toContain("f0000000-0000-4000-8000-000000000001/Gone Before/gone_before_0306");
      expect(departed).toMatch(new RegExp(`${LEAVER_USER}/Lee Leaver/.*leaver305`));
      expect(scalar(asServiceRole(`select count(*) from public.read_story_departures('d0000000-0000-4000-8000-0000000000ee')`))).toBe("0");
      for (const role of ["anon", "authenticated"] as const) {
        const said = await pg.attempt(asBrowserRole(role, role === "anon" ? null : STAYER_USER, read));
        expect(said.ok).toBe(false);
      }
    });

    it("never gives a deleted holder's founding member number to somebody else", () => {
      const [granted] = inRolledBackTransaction([
        `update public.profiles set founding_member_number = null where id in ('${STAYER_PROFILE}', 'c0000000-0000-4000-8000-000000000002')`,
        `select pubmax_private.grant_founding_member_number('${STAYER_PROFILE}')`,
      ]);
      expect(granted).toBe("8");
    });

    it("deletes a moderator and keeps the evidence they decided", () => {
      const [users, evidence, role] = inRolledBackTransaction([
        `delete from auth.users where id = '${STAYER_USER}'`,
        `select count(*) from auth.users where id = '${STAYER_USER}'`,
        `select count(*) from public.profile_cover_illegal_evidence where decided_by = 'f0000000-0000-4000-8000-000000000001'`,
        `select concat_ws(',', profile_id is null, active, revoked_at is not null, display_name) from public.private_social_staff_roles where id = 'f0000000-0000-4000-8000-000000000001'`,
      ]);
      expect([users, evidence, role]).toEqual(["0", "1", "t,f,t,Deleted user"]);
    });

    it("refuses a handle shaped like the deleted-user marker", () => {
      expect(pg.expectRefusal(
        `insert into public.profiles (id, handle) values ('d0000000-0000-4000-8000-0000000000fe', 'x0123456789abcdef0123')`,
      )).toMatch(/23505/);
      expect(pg.expectRefusal(
        `update public.profiles set handle = 'x0123456789abcdef0123' where id = '${STAYER_PROFILE}'`,
      )).toMatch(/23505/);
      expect(inRolledBackTransaction([
        `update public.profiles set handle = 'x0123456789abcdef012' where id = '${STAYER_PROFILE}'`,
        `select handle from public.profiles where id = '${STAYER_PROFILE}'`,
      ])).toEqual(["x0123456789abcdef012"]);
    });

    it("a retired handle cannot be claimed again", () => {
      const said = pg.expectRefusal(
        `insert into public.profiles (id, handle) values ('d0000000-0000-4000-8000-0000000000ff', 'oldleaver305')`,
      );
      expect(said).toMatch(/23505/);
    });

    it("a late write under the deleted handle is refused", () => {
      const said = pg.expectRefusal(
        `insert into public.pint_drops (venue_id, handle, price_gbp) values ('venue-1', 'leaver305', 5)`,
      );
      expect(said).toMatch(/author_account_deleted/);
    });

    it("refuses a late Wanted for a deleted profile and accepts a live author", () => {
      const said = pg.expectRefusal(
        `insert into public.wanteds (owner_actor, venue_kind, venue_id) values ('profile:${LEAVER_PROFILE}', 'curated', 'venue-2')`,
      );
      expect(said).toMatch(/P0262/);
      expect(said).toMatch(/author_account_deleted/);
      expect(inRolledBackTransaction([
        `insert into public.wanteds (owner_actor, venue_kind, venue_id) values ('profile:${STAYER_PROFILE}', 'curated', 'venue-2')`,
        `select count(*) from public.wanteds where owner_actor = 'profile:${STAYER_PROFILE}' and venue_id = 'venue-2'`,
      ])).toEqual(['1']);
    });

    it("the Social audit stays append-only outside an account deletion", () => {
      const said = pg.expectRefusal(`delete from public.social_post_edit_audit`);
      expect(said).toMatch(/append-only Social audit/);
    });

    describe("rollback", () => {
      beforeAll(() => {
        pg.applyFile(ROLLBACK);
      });

      it("deleting an account tombstones the profile again", () => {
        const [tombstoned] = inRolledBackTransaction([
          `delete from auth.users where id = '${STAYER_USER}'`,
          `select count(*) from public.profiles where id = '${STAYER_PROFILE}' and tombstoned_at is not null`,
        ]);
        expect(tombstoned).toBe("1");
        expect(archived("profiles")).toBe(1);
      });

      it("brings the ledger back from the archive and removes the Story reader", () => {
        expect(count(`select count(*) from public.account_retention_ledger
          where night_story_ids @> array['d0000000-0000-4000-8000-000000000012'::uuid]`)).toBe(2);
        expect(scalar(`select retired_display_name from public.account_retention_ledger
          where account_user_id = '${LEAVER_USER}'`)).toBe("Lee Leaver");
        expect(scalar(`select to_regprocedure('public.read_story_departures(uuid)') is null`)).toBe("t");
      });

      it("retired handles remain protected", () => {
        expect(pg.expectRefusal(`insert into public.profiles (id, handle) values ('d0000000-0000-4000-8000-0000000000ff', 'oldleaver305')`)).toMatch(/23505/);
        expect(pg.expectRefusal(`insert into public.pint_drops (venue_id, handle, price_gbp) values ('venue-1', 'leaver305', 5)`)).toMatch(/author_account_deleted/);
      });

      it("refuses marker-shaped handles after rollback", () => {
        expect(pg.expectRefusal(`insert into public.profiles (id, handle) values ('d0000000-0000-4000-8000-0000000000fe', 'x0123456789abcdef0123')`)).toMatch(/23505/);
        expect(pg.expectRefusal(`update public.profiles set handle = 'x0123456789abcdef0123' where id = '${STAYER_PROFILE}'`)).toMatch(/23505/);
      });

      it("refuses a late Wanted for a deleted profile after rollback", () => {
        const said = pg.expectRefusal(`insert into public.wanteds (owner_actor, venue_kind, venue_id) values ('profile:${LEAVER_PROFILE}', 'curated', 'venue-2')`);
        expect(said).toMatch(/P0262/);
        expect(said).toMatch(/author_account_deleted/);
        expect(inRolledBackTransaction([
          `insert into public.wanteds (owner_actor, venue_kind, venue_id) values ('profile:${STAYER_PROFILE}', 'curated', 'venue-2')`,
          `select count(*) from public.wanteds where owner_actor = 'profile:${STAYER_PROFILE}' and venue_id = 'venue-2'`,
        ])).toEqual(['1']);
      });

      it("the forward file applies again", () => {
        pg.applyFile(FORWARD);
        expect(
          scalar(`select tgname from pg_catalog.pg_trigger where tgrelid = 'auth.users'::regclass and tgname like 'profiles_%'`),
        ).toBe("profiles_delete_on_auth_user_delete");
      });
    });
  });
});
