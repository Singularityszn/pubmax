-- 0306 rollback: deleting an account tombstones the profile again (the 0264 trigger).
--
-- Cost: rows 0306 already deleted stay deleted, and their copies stay in
-- deleted_account_records, which this rollback keeps (service role only) so no
-- retained record is lost. retired_handles remains in force. The columns
-- 0306 made nullable stay nullable, because kept rows now hold nulls there; their
-- foreign keys get their old delete actions back.
-- account_retention_ledger comes back, refilled from the archive rows in its shape.
-- The founding number grant and the marker-shape claim refusal stay, because
-- archived numbers and markers in kept rows are still there.
-- The crew release and crew write guard keep 0306's departed-account predicate, because
-- accounts deleted under 0306 still have a null profile_id and must stay departed.

begin;

create table if not exists public.account_retention_ledger (
  account_user_id uuid primary key,
  retired_handle text,
  profile_id uuid,
  deleted_at timestamptz not null default now(),
  pint_drop_ids uuid[] not null default '{}'::uuid[],
  visit_report_ids uuid[] not null default '{}'::uuid[],
  community_price_ids uuid[] not null default '{}'::uuid[],
  weather_recommendation_ids uuid[] not null default '{}'::uuid[],
  night_memory_ids uuid[] not null default '{}'::uuid[],
  night_moment_ids uuid[] not null default '{}'::uuid[],
  venue_photo_ids uuid[] not null default '{}'::uuid[],
  retired_display_name text,
  retired_handles text[] not null default '{}'::text[],
  night_story_ids uuid[] not null default '{}'::uuid[]
);

comment on table public.account_retention_ledger is
  'One row per deleted PUBMAXX account: the retired handle and the ids of every contribution it made. Service role only. Deliberately un-indexed beyond its primary key: one row per departure is a small table, and an index per lane would be machinery over a sequential scan.';

create index if not exists account_retention_ledger_night_story_ids_idx
  on public.account_retention_ledger using gin (night_story_ids);

alter table public.account_retention_ledger enable row level security;
revoke all on table public.account_retention_ledger from public, anon, authenticated, service_role;
grant select, insert, update, delete on table public.account_retention_ledger to service_role;
drop policy if exists account_retention_ledger_client_deny on public.account_retention_ledger;
create policy account_retention_ledger_client_deny
  on public.account_retention_ledger
  for all to anon, authenticated
  using (false) with check (false);

insert into public.account_retention_ledger
select (pg_catalog.jsonb_populate_record(null::public.account_retention_ledger, r.row_data)).*
  from public.deleted_account_records r
 where r.source_table = 'account_retention_ledger'
on conflict (account_user_id) do nothing;

drop function if exists public.read_story_departures(uuid);
drop index if exists public.deleted_account_records_story_departures_idx;

drop trigger if exists profiles_delete_on_auth_user_delete on auth.users;
drop trigger if exists profiles_tombstone_on_auth_user_delete on auth.users;
create trigger profiles_tombstone_on_auth_user_delete
  before delete on auth.users
  for each row
  execute function public.stamp_profile_tombstone_on_auth_user_delete();

drop function if exists public.delete_account_on_auth_user_delete();
drop function if exists pubmax_private.archive_account_rows(uuid, text, regclass, text, integer);
drop function if exists pubmax_private.deleted_record_category(text, text);

create or replace function public.reject_social_append_only_change()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  raise exception 'append-only Social audit';
end;
$$;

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

alter table public.social_content_reports drop constraint social_content_reports_reporter_profile_id_fkey;
alter table public.social_content_reports add constraint social_content_reports_reporter_profile_id_fkey
  foreign key (reporter_profile_id) references public.profiles(id) on delete cascade;

alter table public.private_social_accounts drop constraint private_social_accounts_profile_id_fkey;
alter table public.private_social_accounts add constraint private_social_accounts_profile_id_fkey
  foreign key (profile_id) references public.profiles(id) on delete restrict;

alter table public.social_post_edit_audit drop constraint social_post_edit_audit_actor_profile_id_fkey;
alter table public.social_post_edit_audit add constraint social_post_edit_audit_actor_profile_id_fkey
  foreign key (actor_profile_id) references public.profiles(id) on delete restrict;

alter table public.social_post_tag_events drop constraint social_post_tag_events_actor_profile_id_fkey;
alter table public.social_post_tag_events add constraint social_post_tag_events_actor_profile_id_fkey
  foreign key (actor_profile_id) references public.profiles(id) on delete restrict;

alter table public.kitchen_reports drop constraint kitchen_reports_reporter_user_id_fkey;
alter table public.kitchen_reports add constraint kitchen_reports_reporter_user_id_fkey
  foreign key (reporter_user_id) references auth.users(id) on delete cascade;

alter table public.venue_occupancy_reports drop constraint venue_occupancy_reports_reporter_user_id_fkey;
alter table public.venue_occupancy_reports add constraint venue_occupancy_reports_reporter_user_id_fkey
  foreign key (reporter_user_id) references auth.users(id) on delete cascade;

alter table public.regular_night_reports drop constraint regular_night_reports_reporter_user_id_fkey;
alter table public.regular_night_reports add constraint regular_night_reports_reporter_user_id_fkey
  foreign key (reporter_user_id) references auth.users(id) on delete cascade;

alter table public.round_members drop column if exists departed_at;
-- private_social_staff_roles.profile_id stays nullable: a revoked role with no
-- profile still holds kept moderation evidence.

create or replace function public._lock_social_auth_user_accounts()
returns trigger language plpgsql security definer set search_path=''
as $$
begin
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

commit;
