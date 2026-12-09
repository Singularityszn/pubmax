begin;

create table public.listing_rsvps (
  user_id uuid not null references auth.users(id) on delete cascade,
  occurrence_key text not null check (octet_length(occurrence_key) between 1 and 1800),
  status text not null check (status in ('going', 'maybe', 'not_going')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, occurrence_key)
);
create index listing_rsvps_going on public.listing_rsvps (occurrence_key) where status = 'going';
alter table public.listing_rsvps enable row level security;
revoke all on public.listing_rsvps from public, anon, authenticated;
grant select, insert, update, delete on public.listing_rsvps to authenticated, service_role;

create function pubmax_private.rls_listing_rsvp_mate(p_subject uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.profiles viewer, public.profiles subject
    where viewer.user_id = (select auth.uid()) and subject.user_id = p_subject
      and viewer.tombstoned_at is null and subject.tombstoned_at is null
      and public.social_relationship_between_profiles(viewer.id, subject.id) = 'mutual'
  );
$$;
revoke all on function pubmax_private.rls_listing_rsvp_mate(uuid) from public, anon, authenticated;
grant execute on function pubmax_private.rls_listing_rsvp_mate(uuid) to authenticated;

create policy listing_rsvps_read on public.listing_rsvps for select to authenticated
  using (user_id = (select auth.uid()) or (status = 'going' and pubmax_private.rls_listing_rsvp_mate(user_id)));
create policy listing_rsvps_insert on public.listing_rsvps for insert to authenticated
  with check (user_id = (select auth.uid()));
create policy listing_rsvps_update on public.listing_rsvps for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy listing_rsvps_delete on public.listing_rsvps for delete to authenticated
  using (user_id = (select auth.uid()));

create function pubmax_private.listing_rsvp_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end;
$$;
revoke all on function pubmax_private.listing_rsvp_updated_at() from public, anon, authenticated;
create trigger listing_rsvp_updated_at before update on public.listing_rsvps
  for each row execute function pubmax_private.listing_rsvp_updated_at();

-- Only aggregates cross the public boundary. Names and account IDs never do.
create function public.listing_going_counts(p_keys text[])
returns table (occurrence_key text, going_count bigint)
language sql stable security definer set search_path = '' as $$
  select r.occurrence_key, count(*) from public.listing_rsvps r
  where r.occurrence_key = any(p_keys[1:30]) and r.status = 'going'
  group by r.occurrence_key;
$$;
revoke all on function public.listing_going_counts(text[]) from public, anon, authenticated;
grant execute on function public.listing_going_counts(text[]) to anon, authenticated, service_role;

create function public.read_listing_rsvps(p_keys text[], p_users uuid[])
returns setof public.listing_rsvps
language sql stable security invoker set search_path = '' as $$
  select r.* from public.listing_rsvps r
  where r.occurrence_key = any(p_keys[1:30]) and r.user_id = any(p_users);
$$;
revoke all on function public.read_listing_rsvps(text[], uuid[]) from public, anon, authenticated;
grant execute on function public.read_listing_rsvps(text[], uuid[]) to service_role;

-- 0306 discovers auth.users foreign keys, archives these rows, then the cascade removes them.
commit;
