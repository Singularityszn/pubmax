-- 0306: Deleting an account deletes the profile and everything that hangs off it.
-- Captain applies. Agents ship SQL only.
--
-- Before: the auth delete kept the profile row as a tombstone, so the cascades
-- from public.profiles never fired. Follows, cheers, reposts, saves, tags,
-- blocks, mutes, notifications, stories, rankings, reviews, videos, message
-- words and the handle stayed.
--
-- After: a BEFORE DELETE trigger on auth.users
--   1. copies every row it will delete or rewrite into deleted_account_records
--      (service role only), walking every foreign key from the auth user;
--   2. keeps prices and visit reports with every name replaced by one random
--      pseudonym per account;
--   3. keeps moderation reports, illegal-content evidence and anti-abuse audit
--      with the person's id set to null;
--   4. removes the content of messages they sent, ends their seats in plans and
--      groups, and hands a shared league to its next member;
--   5. deletes the profile row, so every cascade fires;
--   6. reserves each handle they held in retired_handles, with no link to them.
--
-- The crew release and the crew write guard learn that a deleted profile means a departed
-- account, so a deleted member's place is freed and their late crew write is refused.
--
-- Profiles that were tombstoned before this file stay as they are.
-- account_retention_ledger moves into deleted_account_records, one row per account
-- in the ledger's own shape, and is dropped. The Story departure reader reads it
-- through read_story_departures, which only the service role can call.
-- A founding member number stays taken after its holder is deleted.
-- A handle shaped like the deleted-user marker (x and 20 hex) cannot be claimed.
--
-- Reverse: supabase/migrations/rollback/20261205170000_0306_account_full_deletion_rollback.sql
-- Proof: __tests__/accountFullDeletionMigrationEffective.test.ts

begin;

create table if not exists public.deleted_account_records (
  id bigint generated always as identity primary key,
  account_user_id uuid not null,
  deleted_at timestamptz not null default now(),
  category text not null,
  source_table text not null,
  source_id text not null,
  row_data jsonb not null,
  constraint deleted_account_records_category_chk check (category in (
    'kept_contribution', 'moderation_evidence', 'abuse_audit',
    'account_record', 'shared_content', 'personal'
  )),
  constraint deleted_account_records_once unique (account_user_id, source_table, source_id)
);

comment on table public.deleted_account_records is
  'A copy of every row a deleted account had, taken before the deletion removed or rewrote it. Service role reads only. No app reader.';

create index if not exists deleted_account_records_account_idx
  on public.deleted_account_records (account_user_id);

alter table public.deleted_account_records enable row level security;
revoke all on table public.deleted_account_records from public, anon, authenticated, service_role;
grant select on table public.deleted_account_records to service_role;
drop policy if exists deleted_account_records_client_deny on public.deleted_account_records;
create policy deleted_account_records_client_deny
  on public.deleted_account_records
  for all to anon, authenticated
  using (false) with check (false);

create table if not exists public.retired_handles (
  handle text primary key,
  retired_at timestamptz not null default now(),
  constraint retired_handles_format_chk check (
    handle = lower(handle) and char_length(handle) between 1 and 30
  )
);

comment on table public.retired_handles is
  'Handles a deleted account held, and the pseudonyms its kept prices carry. Never re-issued. Holds no account link.';

alter table public.retired_handles enable row level security;
revoke all on table public.retired_handles from public, anon, authenticated, service_role;
grant select on table public.retired_handles to service_role;
drop policy if exists retired_handles_client_deny on public.retired_handles;
create policy retired_handles_client_deny
  on public.retired_handles
  for all to anon, authenticated
  using (false) with check (false);

-- The app reads a handle of x and 20 hex characters as a deleted user, so no
-- live profile may hold one.
do $$
begin
  if exists (select 1 from public.profiles where lower(handle) ~ '^x[0-9a-f]{20}$') then
    raise exception '0306: a profile handle has the deleted-user marker shape';
  end if;
end;
$$;

-- When a member's account was deleted. A Round splits a spend only among members
-- who had joined and had not left when it was logged.
alter table public.round_members add column if not exists departed_at timestamptz;

-- A moderator's decisions are kept evidence that names their staff role, so a
-- deleted moderator's role stays, revoked and with no profile.
alter table public.private_social_staff_roles alter column profile_id drop not null;

create or replace function public._lock_social_auth_user_accounts()
returns trigger language plpgsql security definer set search_path=''
as $$
begin
  -- Account deletions run one at a time. This is the first delete trigger on
  -- auth.users, so two linked accounts deleted together cannot lock their shared
  -- rows in opposite orders.
  perform pg_advisory_xact_lock(pg_catalog.hashtextextended('pubmax:account_deletion', 0));
  perform public._lock_social_participant_accounts(array(
    select account.id from public.private_social_accounts account
    where account.supabase_user_id=old.id
  ));
  -- Before the tombstone writes the account row: a Crew write locks a seat row before
  -- it locks the account row for its receipt.
  perform 1 from public.plans where owner_user_id=old.id order by id for update;
  perform 1 from public.plan_crew_members where user_id=old.id for update;
  return old;
end;
$$;

-- The Story departure facts, one row per deleted account, in the ledger's shape.
insert into public.deleted_account_records
  (account_user_id, deleted_at, category, source_table, source_id, row_data)
select l.account_user_id, l.deleted_at, 'account_record', 'account_retention_ledger',
       l.account_user_id::text, pg_catalog.to_jsonb(l)
  from public.account_retention_ledger l
on conflict (account_user_id, source_table, source_id) do update
  set row_data = excluded.row_data, deleted_at = excluded.deleted_at;

create index if not exists deleted_account_records_story_departures_idx
  on public.deleted_account_records using gin ((row_data -> 'night_story_ids'))
  where source_table = 'account_retention_ledger';

-- Every deleted account linked to a Story, with the handles and name to redact.
create or replace function public.read_story_departures(p_story_id uuid)
returns table (
  account_user_id uuid,
  retired_handle text,
  retired_display_name text,
  retired_handles text[]
)
language sql
stable
security definer
set search_path to ''
as $$
  select r.account_user_id,
         r.row_data ->> 'retired_handle',
         r.row_data ->> 'retired_display_name',
         array(select pg_catalog.jsonb_array_elements_text(
           coalesce(r.row_data -> 'retired_handles', '[]'::jsonb)))
    from public.deleted_account_records r
   where r.source_table = 'account_retention_ledger'
     and (r.row_data -> 'night_story_ids') ? p_story_id::text
$$;

revoke all on function public.read_story_departures(uuid) from public, anon, authenticated;
grant execute on function public.read_story_departures(uuid) to service_role;

-- A deleted holder's founding member number is never given out again: the
-- archived profile still counts as taken.
create or replace function pubmax_private.grant_founding_member_number(
  p_profile_id uuid
)
returns integer
language plpgsql
security definer
set search_path = pubmax_private, public
as $$
declare
  v_existing integer;
  v_taken integer;
  v_highest integer;
begin
  if p_profile_id is null then
    return null;
  end if;

  perform pg_advisory_xact_lock(hashtextextended('pubmax:founding_member_number', 0));

  select founding_member_number into v_existing
    from public.profiles
   where id = p_profile_id;
  if v_existing is not null then
    return v_existing;
  end if;

  if not exists (
    select 1 from public.profiles
     where id = p_profile_id
       and user_id is not null
       and tombstoned_at is null
       and founding_member_excluded = false
  ) then
    return null;
  end if;

  select count(*), coalesce(max(numbers.n), 0)
    into v_taken, v_highest
    from (
      select p.founding_member_number as n
        from public.profiles p
       where p.founding_member_number is not null
      union all
      select (r.row_data ->> 'founding_member_number')::integer
        from public.deleted_account_records r
       where r.source_table = 'profiles'
         and r.row_data ->> 'founding_member_number' is not null
         and not exists (
           select 1 from public.profiles p where p.id::text = r.row_data ->> 'id'
         )
    ) numbers;

  if v_taken >= 100 or v_highest >= 100 then
    return null;
  end if;

  update public.profiles
     set founding_member_number = v_highest + 1,
         updated_at = now()
   where id = p_profile_id;

  return v_highest + 1;
end;
$$;

revoke all on function pubmax_private.grant_founding_member_number(uuid)
  from public, anon, authenticated;
grant execute on function pubmax_private.grant_founding_member_number(uuid)
  to service_role;

-- Kept rows lose the person, not the row.
alter table public.social_content_reports alter column reporter_profile_id drop not null;
alter table public.social_content_reports drop constraint social_content_reports_reporter_profile_id_fkey;
alter table public.social_content_reports add constraint social_content_reports_reporter_profile_id_fkey
  foreign key (reporter_profile_id) references public.profiles(id) on delete set null;

alter table public.private_social_accounts alter column profile_id drop not null;
alter table public.private_social_accounts drop constraint private_social_accounts_profile_id_fkey;
alter table public.private_social_accounts add constraint private_social_accounts_profile_id_fkey
  foreign key (profile_id) references public.profiles(id) on delete set null;

alter table public.social_post_edit_audit alter column actor_profile_id drop not null;
alter table public.social_post_edit_audit drop constraint social_post_edit_audit_actor_profile_id_fkey;
alter table public.social_post_edit_audit add constraint social_post_edit_audit_actor_profile_id_fkey
  foreign key (actor_profile_id) references public.profiles(id) on delete set null;

alter table public.social_post_tag_events alter column actor_profile_id drop not null;
alter table public.social_post_tag_events drop constraint social_post_tag_events_actor_profile_id_fkey;
alter table public.social_post_tag_events add constraint social_post_tag_events_actor_profile_id_fkey
  foreign key (actor_profile_id) references public.profiles(id) on delete set null;

alter table public.kitchen_reports alter column reporter_user_id drop not null;
alter table public.kitchen_reports drop constraint kitchen_reports_reporter_user_id_fkey;
alter table public.kitchen_reports add constraint kitchen_reports_reporter_user_id_fkey
  foreign key (reporter_user_id) references auth.users(id) on delete set null;

alter table public.venue_occupancy_reports alter column reporter_user_id drop not null;
alter table public.venue_occupancy_reports drop constraint venue_occupancy_reports_reporter_user_id_fkey;
alter table public.venue_occupancy_reports add constraint venue_occupancy_reports_reporter_user_id_fkey
  foreign key (reporter_user_id) references auth.users(id) on delete set null;

alter table public.regular_night_reports alter column reporter_user_id drop not null;
alter table public.regular_night_reports drop constraint regular_night_reports_reporter_user_id_fkey;
alter table public.regular_night_reports add constraint regular_night_reports_reporter_user_id_fkey
  foreign key (reporter_user_id) references auth.users(id) on delete set null;

-- The category a copied row is filed under, by its table.
create or replace function pubmax_private.deleted_record_category(p_table text, p_default text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_table in (
      'pint_drops', 'structured_visit_reports', 'weather_recommendations',
      'community_prices', 'community_price_reports', 'price_confirms',
      'deal_prices', 'deal_price_reports', 'venue_ratings', 'drink_ratings',
      'kitchen_reports', 'venue_occupancy_reports', 'regular_night_reports'
    ) then 'kept_contribution'
    when p_table in (
      'social_content_reports', 'profile_cover_illegal_evidence',
      'social_moderation_actions', 'social_post_edit_audit', 'social_post_tag_events',
      'social_post_media_lifecycle_events', 'social_interaction_moderation_jobs',
      'social_post_moderation_actions', 'social_post_moderation_jobs'
    ) then 'moderation_evidence'
    when p_table in (
      'referral_erasure_blocks', 'private_social_account_audit',
      'social_account_moderation_audit', 'private_social_accounts',
      'private_social_crew_write_receipts'
    ) then 'abuse_audit'
    when p_table in (
      'profiles', 'profile_handle_aliases', 'account_retention_ledger',
      'pubmax_private.founding_member_renumber_0190'
    ) then 'account_record'
    when p_table in (
      'conversations', 'conversation_members', 'messages', 'message_poll_votes',
      'plans', 'rounds', 'leagues', 'league_members', 'night_stories',
      'night_story_contributors', 'night_story_publish_proposals'
    ) or p_table like 'plan\_%' or p_table like 'round\_%' or p_table like 'social\_crew%'
      then 'shared_content'
    else p_default
  end
$$;

-- Copies the rows of p_table that p_where selects, then every row that refers
-- to them by a foreign key. Credentials are left out of the copy.
create or replace function pubmax_private.archive_account_rows(
  p_account uuid,
  p_category text,
  p_table regclass,
  p_where text,
  p_depth integer default 0
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text;
  v_fk record;
begin
  if p_depth > 6 then return; end if;
  select case when n.nspname = 'public' then c.relname else n.nspname || '.' || c.relname end
    into v_name
    from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace
   where c.oid = p_table;

  execute format(
    'insert into public.deleted_account_records
       (account_user_id, category, source_table, source_id, row_data)
     select $1, $2, %L,
            coalesce(r.j ->> ''id'', pg_catalog.md5(r.j::text)),
            coalesce((select pg_catalog.jsonb_object_agg(e.key, e.value)
                        from pg_catalog.jsonb_each(r.j) e
                       where e.key !~ ''(^|_)(token|ciphertext|verifier|password|secret)($|_)|(token|key|nonce|request|endpoint)_hash$''),
                     ''{}''::jsonb)
       from (select pg_catalog.to_jsonb(t) as j from %s t where %s) r
     on conflict (account_user_id, source_table, source_id) do update
       set row_data = public.deleted_account_records.row_data || excluded.row_data',
    v_name, p_table, p_where)
  using p_account, pubmax_private.deleted_record_category(v_name, p_category);

  if v_name in ('pint_drops', 'structured_visit_reports', 'weather_recommendations',
    'community_prices', 'venue_ratings', 'drink_ratings', 'messages', 'conversations',
    'conversation_members', 'rounds', 'round_members', 'round_stops', 'round_spends',
    'leagues', 'plan_crew_members', 'plan_route_proposals', 'plan_constraints') then return; end if;
  if v_name = 'plans' then
    p_where := format('(%s) and not exists (select 1 from public.plan_crew_members cm where cm.plan_id = t.id and cm.user_id is distinct from %L::uuid and cm.membership_revoked_at is null)', p_where, p_account);
  end if;

  for v_fk in
    select c.conrelid::regclass as child, cc.relname as child_name, cn.nspname as child_schema, a.attname as child_col, ra.attname as parent_col
      from pg_catalog.pg_constraint c
      join pg_catalog.pg_class cc on cc.oid = c.conrelid
      join pg_catalog.pg_namespace cn on cn.oid = cc.relnamespace
      join pg_catalog.pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
      join pg_catalog.pg_attribute ra on ra.attrelid = c.confrelid and ra.attnum = c.confkey[1]
     where c.contype = 'f'
       and c.confrelid = p_table
       and (v_name in ('auth.users', 'profiles') or c.confdeltype = 'c')
       and pg_catalog.cardinality(c.conkey) = 1
       and cn.nspname in ('public', 'pubmax_private')
  loop
    if v_fk.child_col ~ '^(confirmed|resolved|approved)_by($|_)' then
      execute format(
        'insert into public.deleted_account_records (account_user_id, category, source_table, source_id, row_data)
         select $1, $2, %L, t.id::text, pg_catalog.jsonb_build_object(''id'', t.id, %L, to_jsonb(t)->%L)
           from %s t where %I in (select t.%I from %s t where %s)
         on conflict (account_user_id, source_table, source_id) do update
           set row_data = public.deleted_account_records.row_data || excluded.row_data',
        case when v_fk.child_schema = 'public' then v_fk.child_name else v_fk.child_schema || '.' || v_fk.child_name end,
        v_fk.child_col, v_fk.child_col, v_fk.child, v_fk.child_col, v_fk.parent_col, p_table, p_where)
        using p_account, pubmax_private.deleted_record_category(v_fk.child_name, p_category);
      continue;
    end if;
    perform pubmax_private.archive_account_rows(
      p_account, p_category, v_fk.child,
      format('%I in (select t.%I from %s t where %s)', v_fk.child_col, v_fk.parent_col, p_table, p_where),
      p_depth + 1);
  end loop;
end;
$$;

revoke all on function pubmax_private.archive_account_rows(uuid, text, regclass, text, integer) from public, anon, authenticated;
revoke all on function pubmax_private.deleted_record_category(text, text) from public, anon, authenticated;

-- A retired handle, or one shaped like the deleted-user marker, is never claimed.
create or replace function pubmax_private.refuse_profile_handle_held_by_alias()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
begin
  if exists (
    select 1
      from public.profile_handle_aliases as alias
     where lower(alias.handle) = lower(new.handle)
       and alias.profile_id <> new.id
  ) or exists (
    select 1 from public.retired_handles r where r.handle = lower(new.handle)
  ) or lower(new.handle) ~ '^x[0-9a-f]{20}$' then
    raise exception 'profile handle % is held by another profile''s alias', new.handle
      using errcode = '23505';
  end if;
  return new;
end;
$$;

create or replace function public._lock_live_author(p_profile_id uuid)
returns void language plpgsql security definer set search_path=''
as $$
declare
  v_user uuid;
  v_tombstoned_at timestamptz;
begin
  select p.user_id, p.tombstoned_at into v_user, v_tombstoned_at
    from public.profiles p where p.id = p_profile_id;
  if not found then
    raise exception using errcode = 'P0262', message = 'author_account_deleted';
  end if;
  if v_tombstoned_at is null then
    if v_user is null then return; end if;
    perform 1 from auth.users u where u.id = v_user for key share;
    if found then return; end if;
  end if;
  raise exception using errcode = 'P0262', message = 'author_account_deleted';
end;
$$;

-- A late writer under a deleted handle is refused once the profile row is gone.
create or replace function public._refuse_deleted_handle_write()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_row jsonb := pg_catalog.to_jsonb(new);
  v_column text;
  v_handle text;
  v_profile uuid;
begin
  foreach v_column in array tg_argv loop
    v_handle := pg_catalog.lower(v_row ->> v_column);
    continue when v_handle is null;
    for v_profile in
      select p.id from public.profiles p where pg_catalog.lower(p.handle) = v_handle
      union
      select a.profile_id from public.profile_handle_aliases a where pg_catalog.lower(a.handle) = v_handle
    loop
      perform public._lock_live_author(v_profile);
    end loop;
    if exists (select 1 from public.retired_handles r where r.handle = v_handle) then
      raise exception using errcode = 'P0262', message = 'author_account_deleted';
    end if;
  end loop;
  return new;
end;
$$;

-- The Social audit stays append-only, except inside an account deletion, which
-- copies each audit row into deleted_account_records before it goes.
create or replace function public.reject_social_append_only_change()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  if current_setting('pubmax.account_deletion', true) = 'on' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  raise exception 'append-only Social audit';
end;
$$;

create or replace function public.delete_account_on_auth_user_delete()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_profile_id uuid;
  v_handle text;
  v_display_name text;
  v_handles text[];
  v_alias text := 'x' || substr(md5(random()::text || clock_timestamp()::text || old.id::text), 1, 20);
  v_marker text;
  v_round_markers jsonb;
  v_actor text;
  v_member_ids uuid[];
  v_shared record;
  v_archive record;
  v_dup record;
  v_extra text;
begin
  select p.id, p.handle, p.display_name
    into v_profile_id, v_handle, v_display_name
    from public.profiles p
   where p.user_id = old.id
   limit 1;
  v_actor := 'profile:' || v_profile_id::text;
  perform set_config('pubmax.account_deletion', 'on', true);

  select coalesce(array_agg(distinct h.handle), '{}'::text[])
    into v_handles
    from (
      select lower(v_handle) as handle where v_handle is not null
      union
      select v_handle where v_handle is not null
      union
      select lower(a.handle)
        from public.profile_handle_aliases a
       where v_profile_id is not null and a.profile_id = v_profile_id
    ) h;

  -- The Story departure facts, in the shape read_story_departures reads.
  insert into public.deleted_account_records
    (account_user_id, category, source_table, source_id, row_data)
  values (old.id, 'account_record', 'account_retention_ledger', old.id::text, jsonb_build_object(
    'account_user_id', to_jsonb(old.id),
    'retired_handle', to_jsonb(v_handle),
    'profile_id', to_jsonb(v_profile_id),
    'deleted_at', to_jsonb(now()),
    'retired_display_name', to_jsonb(v_display_name),
    'retired_handles', to_jsonb(v_handles),
    'night_story_ids', to_jsonb(coalesce((select array_agg(distinct linked.story_id order by linked.story_id)
      from (
        select c.story_id from public.night_story_contributors c where c.profile_id = old.id
        union
        select c.story_id from public.night_moment_consents c where c.owner_id = old.id
      ) linked), '{}')),
    'pint_drop_ids', to_jsonb(coalesce((select array_agg(d.id order by d.id) from public.pint_drops d
               where d.handle = any(v_handles)), '{}')),
    'visit_report_ids', to_jsonb(coalesce((select array_agg(r.id order by r.id) from public.structured_visit_reports r
               where r.handle = any(v_handles)), '{}')),
    'community_price_ids', to_jsonb(coalesce((select array_agg(c.id order by c.id) from public.community_prices c
               where v_profile_id is not null and c.actor = v_actor), '{}')),
    'weather_recommendation_ids', to_jsonb(coalesce((select array_agg(w.id order by w.id) from public.weather_recommendations w
               where w.contributor_handle = any(v_handles)), '{}')),
    'night_memory_ids', to_jsonb(coalesce((select array_agg(m.id order by m.id) from public.night_memories m
               where m.owner_id = old.id), '{}')),
    'night_moment_ids', to_jsonb(coalesce((select array_agg(mo.id order by mo.id) from public.night_moments mo
               where mo.owner_id = old.id), '{}')),
    'venue_photo_ids', to_jsonb(coalesce((select array_agg(vp.id order by vp.id) from public.venue_photos vp
               where v_profile_id is not null and vp.author_profile_id = v_profile_id), '{}'))
  ))
  on conflict (account_user_id, source_table, source_id) do update
    set row_data = excluded.row_data, deleted_at = excluded.deleted_at;

  -- 1. The copy, before anything changes.
  perform pubmax_private.archive_account_rows(old.id, 'personal', 'auth.users'::regclass,
    format('id = %L', old.id));
  if cardinality(v_handles) > 0 then
    perform pubmax_private.archive_account_rows(old.id, 'personal', t.tbl, format('lower(%I) = any(%L)', t.col, v_handles))
      from (values
        ('public.pint_drops'::regclass, 'handle'),
        ('public.structured_visit_reports'::regclass, 'handle'),
        ('public.weather_recommendations'::regclass, 'contributor_handle'),
        ('public.community_prices'::regclass, 'contributor_handle'),
        ('public.venue_ratings'::regclass, 'handle'),
        ('public.drink_ratings'::regclass, 'handle'),
        ('public.messages'::regclass, 'sender_handle'),
        ('public.conversations'::regclass, 'handle_a'),
        ('public.conversations'::regclass, 'handle_b'),
        ('public.conversations'::regclass, 'created_by_handle'),
        ('public.rounds'::regclass, 'created_by_handle'),
        ('public.round_stops'::regclass, 'added_by_handle'),
        ('public.conversation_members'::regclass, 'handle'),
        ('public.message_poll_votes'::regclass, 'voter_handle'),
        ('public.conversation_deletions'::regclass, 'handle'),
        ('pubmax_private.conversation_message_reads'::regclass, 'handle'),
        ('public.pub_presence'::regclass, 'handle'),
        ('public.notifications'::regclass, 'recipient_handle'),
        ('public.notifications'::regclass, 'actor_handle'),
        ('public.round_members'::regclass, 'handle'),
        ('public.round_spends'::regclass, 'payer_handle'),
        ('public.round_spends'::regclass, 'recorded_by_handle')
      ) as t(tbl, col);
  end if;
  if v_profile_id is not null then
    perform pubmax_private.archive_account_rows(old.id, 'personal', t.tbl, format('%I = %L', t.col, t.val))
      from (values
        ('public.community_prices'::regclass, 'actor', v_actor),
        ('public.price_confirms'::regclass, 'actor', v_actor),
        ('public.deal_prices'::regclass, 'actor', v_actor),
        ('public.wanteds'::regclass, 'owner_actor', v_actor),
        ('public.step_out_nudge_prefs'::regclass, 'owner_actor', v_actor),
        ('public.messages'::regclass, 'sender_profile_id', v_profile_id::text),
        ('public.profile_cover_illegal_evidence'::regclass, 'profile_id', v_profile_id::text),
        ('public.social_post_media_lifecycle_events'::regclass, 'actor_profile_id', v_profile_id::text)
      ) as t(tbl, col, val);
    -- Reports about their content name it by id, with no foreign key.
    perform pubmax_private.archive_account_rows(old.id, 'personal', 'public.social_content_reports'::regclass,
      format('content_id in (select id from public.social_posts where author_profile_id = %1$L
                             union select id from public.social_comments where author_profile_id = %1$L
                             union select id from public.social_quotes where author_profile_id = %1$L
                             union select %1$L::uuid)', v_profile_id));
  end if;

  select coalesce(array_agg(cm.id), '{}') into v_member_ids
    from public.plan_crew_members cm where cm.user_id = old.id;
  if cardinality(v_member_ids) > 0 then
    for v_archive in select * from (values
      ('public.plan_votes'::regclass, 'member_id'),
      ('public.plan_vote_requests'::regclass, 'member_id'),
      ('public.plan_vibe_votes'::regclass, 'member_id'),
      ('public.plan_vibe_vote_requests'::regclass, 'member_id'),
      ('public.plan_member_group_prefs'::regclass, 'member_id'),
      ('public.plan_member_group_pref_requests'::regclass, 'member_id'),
      ('public.plan_invite_rsvps'::regclass, 'member_id'),
      ('public.plan_live_location_stops'::regclass, 'member_id'),
      ('public.plan_live_locations'::regclass, 'member_id'),
      ('public.plan_account_join_requests'::regclass, 'member_id'),
      ('public.plan_constraints'::regclass, 'member_id'),
      ('public.plan_route_proposals'::regclass, 'proposed_by_member_id')
    ) as x(tbl, col) loop
      perform pubmax_private.archive_account_rows(old.id, 'personal', v_archive.tbl,
        format('%I = any(%L::uuid[])', v_archive.col, v_member_ids), 6);
    end loop;
    insert into public.deleted_account_records (account_user_id, category, source_table, source_id, row_data)
    select old.id, 'shared_content', 'plan_constraints', id::text,
           jsonb_build_object('id', id, 'resolution_evidence', resolution_evidence)
      from public.plan_constraints
     where resolved_by_member_id = any(v_member_ids) and not (member_id = any(v_member_ids))
       and resolution_evidence is not null
    on conflict (account_user_id, source_table, source_id) do update
      set row_data = public.deleted_account_records.row_data || excluded.row_data;
  end if;

  -- 2. Prices and visit reports stay, under one pseudonym per account.
  insert into public.retired_handles (handle)
  select h from unnest(v_handles || array[v_alias]) h
   where h = lower(h)
  on conflict (handle) do nothing;

  if cardinality(v_handles) > 0 then
    -- A renamed account can hold one contribution key under two handles. A rating or a
    -- weather tip keeps only the newest, as the app's own upsert does. A Pint Drop or a
    -- visit report keeps every row: an older duplicate gets its own extra pseudonym.
    delete from public.venue_ratings r
     where r.handle = any(v_handles)
       and exists (select 1 from public.venue_ratings n
                    where n.venue_id = r.venue_id and n.handle = any(v_handles)
                      and (n.created_at, n.id) > (r.created_at, r.id));
    delete from public.drink_ratings r
     where r.handle = any(v_handles)
       and exists (select 1 from public.drink_ratings n
                    where n.drink_ref = r.drink_ref and n.handle = any(v_handles)
                      and (n.created_at, n.id) > (r.created_at, r.id));
    delete from public.weather_recommendations r
     where r.contributor_handle = any(v_handles)
       and exists (select 1 from public.weather_recommendations n
                    where n.venue_id = r.venue_id and n.condition = r.condition
                      and n.contributor_handle = any(v_handles)
                      and (n.submitted_at, n.id) > (r.submitted_at, r.id));
    for v_dup in
      select 'pint_drops' as tbl, d.id from public.pint_drops d
       where d.handle = any(v_handles)
         and d.price_gbp is not null and d.status <> 'hidden' and d.price_day is not null
         and exists (select 1 from public.pint_drops n
                      where n.venue_id = d.venue_id and n.price_day = d.price_day
                        and n.handle = any(v_handles)
                        and n.price_gbp is not null and n.status <> 'hidden'
                        and (n.created_at, n.id) > (d.created_at, d.id))
      union all
      select 'structured_visit_reports', v.id from public.structured_visit_reports v
       where v.handle = any(v_handles)
         and exists (select 1 from public.structured_visit_reports n
                      where n.venue_id = v.venue_id and n.visited_at = v.visited_at
                        and n.handle = any(v_handles)
                        and (n.created_at, n.id) > (v.created_at, v.id))
    loop
      v_extra := 'x' || substr(md5(random()::text || clock_timestamp()::text || v_dup.id::text), 1, 20);
      insert into public.retired_handles (handle) values (v_extra) on conflict (handle) do nothing;
      if v_dup.tbl = 'pint_drops' then
        update public.pint_drops
           set handle = v_extra, author_retired_at = coalesce(author_retired_at, now())
         where id = v_dup.id;
      else
        update public.structured_visit_reports
           set handle = v_extra, author_retired_at = coalesce(author_retired_at, now())
         where id = v_dup.id;
      end if;
    end loop;
    update public.pint_drops
       set handle = v_alias, author_retired_at = coalesce(author_retired_at, now())
     where handle = any(v_handles);
    update public.structured_visit_reports
       set handle = v_alias, author_retired_at = coalesce(author_retired_at, now())
     where handle = any(v_handles);
    update public.weather_recommendations
       set contributor_handle = v_alias, author_retired_at = coalesce(author_retired_at, now())
     where contributor_handle = any(v_handles);
    update public.community_prices set contributor_handle = v_alias
     where contributor_handle = any(v_handles);
    update public.venue_ratings set handle = v_alias where handle = any(v_handles);
    update public.drink_ratings set handle = v_alias where handle = any(v_handles);
  end if;
  if v_profile_id is not null then
    update public.community_prices set actor = 'retired:' || v_alias where actor = v_actor;
    update public.price_confirms set actor = 'retired:' || v_alias where actor = v_actor;
    update public.deal_prices set actor = 'retired:' || v_alias where actor = v_actor;
  end if;

  update public.social_crews c
     set description = 'Deleted user'
   where c.description is not null
     and exists (select 1 from public.private_social_accounts a
                  where a.id = c.owner_account_id and a.supabase_user_id = old.id)
     and exists (select 1 from public.plans p
                  where p.id = c.plan_id and p.owner_user_id = old.id);

  -- 3. Social account: suspended and unbound, kept so a banned person cannot rejoin.
  update public.private_social_accounts
     set ownership_state = 'suspended',
         ownership_changed_at = now(),
         supabase_user_id = null,
         updated_at = now()
   where supabase_user_id = old.id;

  -- 4. What they shared with other people.
    for v_shared in
      select c.id from public.conversations c
       where lower(c.handle_a) = any(v_handles) or lower(c.handle_b) = any(v_handles)
          or lower(c.created_by_handle) = any(v_handles)
          or exists (select 1 from public.conversation_members cm where cm.conversation_id = c.id and lower(cm.handle) = any(v_handles))
          or exists (select 1 from public.messages m where m.conversation_id = c.id and (lower(m.sender_handle) = any(v_handles) or m.sender_user_id = old.id or m.sender_profile_id = v_profile_id))
    loop
      v_marker := 'x' || substr(md5(random()::text || clock_timestamp()::text || v_shared.id::text), 1, 20);
      insert into public.retired_handles(handle) values (v_marker);
      delete from public.conversation_members cm
       where cm.conversation_id = v_shared.id and lower(cm.handle) = any(v_handles)
         and cm.handle <> (select cm2.handle from public.conversation_members cm2
           where cm2.conversation_id = v_shared.id and lower(cm2.handle) = any(v_handles)
           order by cm2.joined_at, cm2.handle limit 1);
      update public.conversation_members set handle = v_marker, left_at = coalesce(left_at, now())
       where conversation_id = v_shared.id and lower(handle) = any(v_handles);
      update public.conversations
         set handle_a = case when kind = 'direct' then least(case when lower(handle_a) = any(v_handles) then v_marker else handle_a end, case when lower(handle_b) = any(v_handles) then v_marker else handle_b end) end,
             handle_b = case when kind = 'direct' then greatest(case when lower(handle_a) = any(v_handles) then v_marker else handle_a end, case when lower(handle_b) = any(v_handles) then v_marker else handle_b end) end,
             user_id_a = case when kind = 'direct' and (case when lower(handle_a) = any(v_handles) then v_marker else handle_a end) < (case when lower(handle_b) = any(v_handles) then v_marker else handle_b end) then case when lower(handle_a) = any(v_handles) then null else user_id_a end else case when lower(handle_b) = any(v_handles) then null else user_id_b end end,
             user_id_b = case when kind = 'direct' and (case when lower(handle_a) = any(v_handles) then v_marker else handle_a end) < (case when lower(handle_b) = any(v_handles) then v_marker else handle_b end) then case when lower(handle_b) = any(v_handles) then null else user_id_b end else case when lower(handle_a) = any(v_handles) then null else user_id_a end end,
             title = case when kind = 'group' and lower(created_by_handle) = any(v_handles) then null else title end,
             created_by_handle = case when lower(created_by_handle) = any(v_handles) then v_marker else created_by_handle end
       where id = v_shared.id;
      update public.messages m
         set sender_handle = v_marker,
             body = case when m.flagged_at is not null then m.body else '' end,
             attachment_kind = null, attachment_object_key = null, attachment_width = null,
             attachment_height = null, attachment_venue_id = null, attachment_contact_handle = null,
             attachment_plan_id = null, attachment_poll_question = null, attachment_poll_options = null,
             unsent_at = coalesce(m.unsent_at, now()), sender_user_id = null, sender_profile_id = null
       where m.conversation_id = v_shared.id and (m.sender_user_id = old.id
          or (v_profile_id is not null and m.sender_profile_id = v_profile_id)
          or lower(m.sender_handle) = any(v_handles));
    end loop;
    for v_shared in
      select r.id from public.rounds r where lower(r.created_by_handle) = any(v_handles)
        or exists (select 1 from public.round_members m where m.round_id = r.id and lower(m.handle) = any(v_handles))
        or exists (select 1 from public.round_stops s where s.round_id = r.id and lower(s.added_by_handle) = any(v_handles))
        or exists (select 1 from public.round_spends s where s.round_id = r.id and (lower(s.payer_handle) = any(v_handles) or lower(s.recorded_by_handle) = any(v_handles)))
    loop
      if exists (select 1 from public.rounds r where r.id = v_shared.id and lower(r.created_by_handle) = any(v_handles))
        and not exists (select 1 from public.round_members m where m.round_id = v_shared.id and not (lower(m.handle) = any(v_handles))) then
        perform pubmax_private.archive_account_rows(old.id, 'personal', t.tbl, format('round_id = %L', v_shared.id))
          from (values ('public.round_members'::regclass), ('public.round_stops'::regclass), ('public.round_spends'::regclass)) as t(tbl);
        perform pubmax_private.archive_account_rows(old.id, 'personal', 'public.round_price_line_charges'::regclass,
          format('spend_id in (select id from public.round_spends where round_id = %L)', v_shared.id));
        delete from public.rounds where id = v_shared.id;
        continue;
      end if;
      -- Each handle the person used in this Round gets its own marker, so a person
      -- who joined under two handles keeps two member rows and every share stays.
      select coalesce(jsonb_object_agg(h, 'x' || substr(md5(random()::text || clock_timestamp()::text || v_shared.id::text || h), 1, 20)), '{}'::jsonb)
        into v_round_markers
        from (select distinct h from (
          select lower(created_by_handle) as h from public.rounds where id = v_shared.id
          union all select lower(handle) from public.round_members where round_id = v_shared.id
          union all select lower(added_by_handle) from public.round_stops where round_id = v_shared.id
          union all select lower(payer_handle) from public.round_spends where round_id = v_shared.id
          union all select lower(recorded_by_handle) from public.round_spends where round_id = v_shared.id
        ) used where h = any(v_handles)) handles;
      insert into public.retired_handles(handle)
      select value from jsonb_each_text(v_round_markers) on conflict do nothing;
      update public.rounds set created_by_handle = v_round_markers ->> lower(created_by_handle), title = ''
       where id = v_shared.id and lower(created_by_handle) = any(v_handles);
      update public.round_members set handle = v_round_markers ->> lower(handle), departed_at = now()
       where round_id = v_shared.id and lower(handle) = any(v_handles);
      update public.round_stops set added_by_handle = v_round_markers ->> lower(added_by_handle)
       where round_id = v_shared.id and lower(added_by_handle) = any(v_handles);
      update public.round_spends
         set payer_handle = coalesce(v_round_markers ->> lower(payer_handle), payer_handle),
             recorded_by_handle = coalesce(v_round_markers ->> lower(recorded_by_handle), recorded_by_handle)
       where round_id = v_shared.id and (lower(payer_handle) = any(v_handles) or lower(recorded_by_handle) = any(v_handles));
    end loop;
  if v_profile_id is not null then
    insert into public.deleted_account_records (account_user_id, category, source_table, source_id, row_data)
    select old.id, 'shared_content', 'round_spends', id::text,
           jsonb_build_object('id', id, 'promotion_actor', promotion_actor)
      from public.round_spends where promotion_actor = v_actor
    on conflict (account_user_id, source_table, source_id) do update
      set row_data = public.deleted_account_records.row_data || excluded.row_data;
    insert into public.deleted_account_records (account_user_id, category, source_table, source_id, row_data)
    select old.id, 'shared_content', 'round_price_line_charges', md5(to_jsonb(c)::text),
           jsonb_build_object('spend_id', spend_id, 'line_index', line_index, 'actor', actor)
      from public.round_price_line_charges c where actor = v_actor
    on conflict (account_user_id, source_table, source_id) do update
      set row_data = public.deleted_account_records.row_data || excluded.row_data;
    update public.round_spends set promotion_actor = 'retired:' || v_alias where promotion_actor = v_actor;
    update public.round_price_line_charges set actor = 'retired:' || v_alias where actor = v_actor;
  end if;

    delete from public.message_poll_votes where lower(voter_handle) = any(v_handles);
    delete from public.conversation_deletions where lower(handle) = any(v_handles);
    delete from pubmax_private.conversation_message_reads where lower(handle) = any(v_handles);
    delete from public.pub_presence where lower(handle) = any(v_handles);
    delete from public.notifications
     where lower(recipient_handle) = any(v_handles) or lower(actor_handle) = any(v_handles);

  -- A plan they ran alone goes. A shared plan stays, and their seat reads as a deleted user.
  delete from public.plans pl
   where pl.owner_user_id = old.id
     and not exists (
       select 1 from public.plan_crew_members cm
        where cm.plan_id = pl.id
          and cm.user_id is distinct from old.id
          and cm.membership_revoked_at is null
     );

  update public.plans
     set title = 'Deleted user', night_context = null
   where owner_user_id = old.id;

  select coalesce(array_agg(cm.id), '{}') into v_member_ids
    from public.plan_crew_members cm where cm.user_id = old.id;
  if cardinality(v_member_ids) > 0 then
    update public.plan_constraints set resolution_evidence = null where resolved_by_member_id = any(v_member_ids) and not (member_id = any(v_member_ids));
    delete from public.plan_constraints where member_id = any(v_member_ids);
    delete from public.plan_route_proposals where proposed_by_member_id = any(v_member_ids);
    delete from public.plan_votes where member_id = any(v_member_ids);
    delete from public.plan_vote_requests where member_id = any(v_member_ids);
    delete from public.plan_vibe_votes where member_id = any(v_member_ids);
    delete from public.plan_vibe_vote_requests where member_id = any(v_member_ids);
    delete from public.plan_member_group_prefs where member_id = any(v_member_ids);
    delete from public.plan_member_group_pref_requests where member_id = any(v_member_ids);
    delete from public.plan_invite_rsvps where member_id = any(v_member_ids);
    delete from public.plan_live_location_stops where member_id = any(v_member_ids);
    delete from public.plan_live_locations where member_id = any(v_member_ids);
    delete from public.plan_account_join_requests where member_id = any(v_member_ids);
    update public.plan_crew_members
       set name = 'Deleted user',
           usual_drink = null,
           token_hash = md5(random()::text || id::text) || md5(clock_timestamp()::text || id::text),
           join_key_hash = null,
           join_request_hash = null,
           recovery_key_hash = null,
           recovery_request_hash = null,
           membership_revoked_at = coalesce(membership_revoked_at, now()),
           updated_at = now()
     where id = any(v_member_ids);
  end if;

  -- A league they own with others passes to the member who joined first after them,
  -- skipping a member whose own deletion is in flight.
  update public.leagues lg
     set owner_user_id = next_owner.user_id
    from (
      select distinct on (lm.league_id) lm.league_id, lm.user_id
        from public.league_members lm
        join public.leagues l on l.id = lm.league_id
       where l.owner_user_id = old.id and lm.user_id <> old.id
         and exists (select 1 from auth.users u where u.id = lm.user_id for key share skip locked)
       order by lm.league_id, lm.joined_at, lm.user_id
    ) next_owner
   where lg.id = next_owner.league_id;

  -- 5. Everything else personal. Lanes keyed by text, then the ones a cascade cannot reach.
  if v_profile_id is not null then
    delete from public.wanteds where owner_actor = v_actor;
    delete from public.step_out_nudge_prefs where owner_actor = v_actor;
    delete from public.social_interaction_moderation_jobs
     where (content_kind = 'comment' and content_id in (
       select id from public.social_comments where author_profile_id = v_profile_id
     )) or (content_kind = 'quote' and content_id in (
       select id from public.social_quotes where author_profile_id = v_profile_id
     ));
    delete from public.social_stories where author_profile_id = v_profile_id;
    delete from public.crawl_stories where author_id = v_profile_id;
    delete from public.social_post_tag_proposals where author_profile_id = v_profile_id;
    delete from public.social_posts where author_profile_id = v_profile_id;
    delete from public.social_post_media where owner_profile_id = v_profile_id;
    update public.private_social_staff_roles
       set profile_id = null, active = false, revoked_at = coalesce(revoked_at, now()), display_name = 'Deleted user'
     where profile_id = v_profile_id;
    delete from public.profiles where id = v_profile_id;
  end if;

  perform set_config('pubmax.account_deletion', 'off', true);
  return old;
end;
$$;

revoke all on function public.delete_account_on_auth_user_delete() from public, anon, authenticated;

-- A departed Social account: unbound, with its profile deleted (0306) or tombstoned (before
-- 0306). profile_id was NOT NULL before 0306, so null can only mean a deletion. Suspended
-- and unbound legacy accounts keep a live profile and stay out.
create or replace function public._release_departed_crew_places(p_crew uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_member record; v_changed integer := 0;
begin
  perform 1 from public.social_crews where id=p_crew for update;
  if not found then return 0; end if;
  for v_member in
    select member.id, member.role, crew.plan_id
    from public.social_crew_members member
    join public.social_crews crew on crew.id=member.crew_id
    join public.private_social_accounts account on account.id=member.social_account_id
    where member.crew_id=p_crew and member.state='active'
      and account.supabase_user_id is null
        and (account.profile_id is null or exists(select 1 from public.profiles profile
          where profile.id=account.profile_id and profile.tombstoned_at is not null))
    order by member.id
    for update of member
  loop
    if v_member.role<>'owner' then
      update public.social_crew_members set state='left',ended_at=now(),updated_at=now() where id=v_member.id;
      v_changed:=v_changed+1;
    else
      update public.plans set status='abandoned'
      where id=v_member.plan_id and status in ('draft','ready','active','ending');
      if found then
        update public.social_crew_join_requests set state='expired',decided_at=now()
        where crew_id=p_crew and state='pending';
        update public.social_crew_invitations set state='expired',decided_at=now()
        where crew_id=p_crew and state='pending';
        v_changed:=v_changed+1;
      end if;
    end if;
  end loop;
  if v_changed>0 then
    update public.social_crews set authority_revision=authority_revision+1,updated_at=now() where id=p_crew;
  end if;
  return v_changed;
end;
$function$;

create or replace function public.release_departed_social_crew_places(p_limit integer DEFAULT 20)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_batch uuid[]; v_crew uuid; v_crews integer := 0; v_changed integer := 0;
begin
  select coalesce(array_agg(locked.id order by locked.plan_id),array[]::uuid[]) into v_batch
  from (
    select crew.id, crew.plan_id from public.social_crews crew
    where exists (
      select 1 from public.social_crew_members member
      join public.plans plan on plan.id=crew.plan_id
      join public.private_social_accounts account on account.id=member.social_account_id
      where member.crew_id=crew.id and member.state='active'
        and account.supabase_user_id is null
        and (account.profile_id is null or exists(select 1 from public.profiles profile
          where profile.id=account.profile_id and profile.tombstoned_at is not null))
        and (member.role<>'owner' or plan.status in ('draft','ready','active','ending'))
    )
    order by crew.plan_id
    limit greatest(1,least(coalesce(p_limit,20),100))
    for update of crew skip locked
  ) locked;
  foreach v_crew in array v_batch
  loop
    v_changed:=v_changed+public._release_departed_crew_places(v_crew);
    v_crews:=v_crews+1;
  end loop;
  return jsonb_build_object('ok',true,'crews',v_crews,'released',v_changed);
end;
$function$;

create or replace function public._social_crew_finish_write(p_actor uuid, p_operation text, p_key text, p_digest text, p_response jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform 1 from public.private_social_accounts where id=p_actor for key share;
  if exists(select 1 from public.private_social_accounts account
      where account.id=p_actor and account.supabase_user_id is null
        and (account.profile_id is null or exists(select 1 from public.profiles profile
          where profile.id=account.profile_id and profile.tombstoned_at is not null))) then
    if p_response @> '{"ok":false}'::jsonb then return p_response; end if;
    raise exception 'social crew write refused: the account was deleted' using errcode='55000';
  end if;
  insert into public.private_social_crew_write_receipts(
    actor_account_id,operation,idempotency_key,payload_digest,response
  ) values(p_actor,p_operation,p_key,p_digest,p_response);
  return p_response;
end;
$function$;


drop trigger if exists profiles_tombstone_on_auth_user_delete on auth.users;
drop trigger if exists profiles_delete_on_auth_user_delete on auth.users;
create trigger profiles_delete_on_auth_user_delete
  before delete on auth.users
  for each row
  execute function public.delete_account_on_auth_user_delete();

drop table public.account_retention_ledger;

commit;
