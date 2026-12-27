-- A pub's tabs: what each table and the bar has ordered, so the pub knows what
-- it sold tonight.
-- Apply only on the captain's instruction. It needs no other pending migration.
--
-- These rows are one pub's private figures. No browser role, export view or
-- public page reads them.
--
-- A TAB NAMES A PLACE, NEVER A DRINKER. `label` is where the tab is in the pub
-- ("Table 4", "Bar", "Garden"), 24 characters at most. No row holds a guest's
-- name, phone, email or account, and no row holds a payment or a card.
--
-- `written_by` is the account of the operator who opened the tab, and it is the
-- only person a row names. The app reads a row only while that account is a
-- verified operator of the pub, so two staff of one pub share its tabs and a
-- later operator of the same pub never reads an earlier operator's tabs. A
-- revoke hides the rows and deletes none.
--
-- THE ROWS LEAVE WITH THE ACCOUNT. `written_by` keys to the auth user with ON
-- DELETE CASCADE, so deleting an account deletes every tab it opened.
begin;

-- `lines` is a list of { field, name, quantity, unitPence }. `field` is the
-- drink and its serving, as the price list and the recipes name it. `unitPence`
-- is the price in whole pence when the line was added, so a later price change
-- never rewrites a tab. `source` says what wrote the tab: the app today, a till
-- file or a till link later. `revision` goes up by one with every change.
create table public.pub_tabs (
  id uuid primary key default gen_random_uuid(),
  venue_id text not null check (char_length(venue_id) between 1 and 120),
  written_by uuid not null references auth.users (id) on delete cascade,
  label text not null check (char_length(label) between 1 and 24),
  status text not null default 'open' check (status in ('open', 'closed', 'void')),
  source text not null default 'app' check (source in ('app')),
  lines jsonb not null default '[]'
    check (case when jsonb_typeof(lines) = 'array' then jsonb_array_length(lines) <= 60 else false end),
  revision integer not null default 0 check (revision >= 0),
  opened_at timestamptz not null default now(),
  closed_at timestamptz,
  check ((status = 'open') = (closed_at is null))
);
create index pub_tabs_written_by_idx on public.pub_tabs (written_by);
create index pub_tabs_venue_status_closed_idx on public.pub_tabs (venue_id, status, closed_at);

alter table public.pub_tabs enable row level security;
create policy pub_tabs_client_deny on public.pub_tabs
  as restrictive for all to anon, authenticated using (false) with check (false);
revoke all on public.pub_tabs from public, anon, authenticated, service_role;
grant select on public.pub_tabs to service_role;

-- The one way to open a tab. A pub keeps at most `p_max` tabs open.
-- `p_venue_ids` holds every id the pub has been stored under, and `p_writers`
-- the accounts that run it now: only their open tabs count. The new tab comes
-- back, or no row when the pub is full.
create function public.open_pub_tab(
  p_venue_id text, p_venue_ids text[], p_writers uuid[], p_written_by uuid, p_label text, p_max integer
) returns setof public.pub_tabs
language plpgsql security definer set search_path = '' as $$
begin
  if (p_venue_id = any (p_venue_ids)) is not true or (p_written_by = any (p_writers)) is not true then
    return;
  end if;
  -- One pub opens one tab at a time, under any id the pub has had.
  perform pg_advisory_xact_lock(hashtextextended(p_venue_ids[1], 341));
  if (select count(*) from public.pub_tabs t
      where t.venue_id = any (p_venue_ids) and t.written_by = any (p_writers) and t.status = 'open') >= p_max then
    return;
  end if;
  return query
    insert into public.pub_tabs as t (venue_id, written_by, label)
    values (p_venue_id, p_written_by, p_label)
    returning t.*;
end $$;

-- The one way to change a tab: new lines, a close or a void. Only an open tab
-- changes, and only for the caller that read its latest revision. `closed` and
-- `void` are final. The answer is null when the pub holds no such tab, and
-- otherwise { changed, tab }: `changed` is false when the tab was not open or
-- another change came first, and `tab` is the row as it stands. So two phones
-- on one tab never lose a round: the second one gets the current tab back.
-- `p_lines` is read only when the tab stays open.
create function public.change_pub_tab(
  p_venue_ids text[], p_writers uuid[], p_id uuid, p_revision integer, p_status text, p_lines jsonb
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_tab public.pub_tabs;
begin
  select * into v_tab from public.pub_tabs t
    where t.id = p_id and t.venue_id = any (p_venue_ids) and t.written_by = any (p_writers)
    for update;
  if not found then
    return null;
  end if;
  if v_tab.status <> 'open' or v_tab.revision is distinct from p_revision then
    return jsonb_build_object('changed', false, 'tab', to_jsonb(v_tab));
  end if;
  update public.pub_tabs t set
    status = p_status,
    lines = case when p_status = 'open' then p_lines else t.lines end,
    revision = t.revision + 1,
    closed_at = case when p_status = 'open' then null else now() end
    where t.id = p_id
    returning t.* into v_tab;
  return jsonb_build_object('changed', true, 'tab', to_jsonb(v_tab));
end $$;

revoke all on function public.open_pub_tab(text, text[], uuid[], uuid, text, integer) from public, anon, authenticated;
revoke all on function public.change_pub_tab(text[], uuid[], uuid, integer, text, jsonb) from public, anon, authenticated;
grant execute on function public.open_pub_tab(text, text[], uuid[], uuid, text, integer) to service_role;
grant execute on function public.change_pub_tab(text[], uuid[], uuid, integer, text, jsonb) to service_role;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'posthog_reader') then
    revoke all on public.pub_tabs from posthog_reader;
    revoke all on function public.open_pub_tab(text, text[], uuid[], uuid, text, integer) from posthog_reader;
    revoke all on function public.change_pub_tab(text[], uuid[], uuid, integer, text, jsonb) from posthog_reader;
  end if;
end $$;

commit;
