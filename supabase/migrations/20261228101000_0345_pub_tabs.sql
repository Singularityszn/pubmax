-- A pub's tabs: what each table and the bar has ordered, so the pub knows what
-- it sold tonight.
-- Apply only on the captain's instruction. It needs no other pending migration.
--
-- These rows are one pub's private figures. No browser role, export view or
-- public page reads them.
--
-- A TAB IS FOR A PLACE IN THE PUB. `label` is where the tab is ("Table 4",
-- "Bar", "Garden"). It is free text of 24 characters at most: the screen asks
-- for a table or a place, and no check here or in the app reads the words. The
-- table has no column for a guest's name, phone, email or account, and no row
-- holds a payment or a card.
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

-- The one rule for what a tab holds. `lines` is a list of at most 60 objects,
-- each with exactly { field, name, quantity, unitPence }. `field` is the drink
-- and its serving, as the price list and the recipes name it, and `name` is the
-- name shown: 1 to 60 characters each. `quantity` is whole, 1 to 999.
-- `unitPence` is the price in whole pence when the line was added, 0 to 50,000,
-- so a later price change never rewrites a tab. Any other key is refused, so
-- a line has no key for a drinker's details.
create function public.pub_tab_lines_valid(p_lines jsonb) returns boolean
language plpgsql immutable set search_path = '' as $$
declare
  v_line jsonb;
begin
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) > 60 then
    return false;
  end if;
  for v_line in select l.line from jsonb_array_elements(p_lines) as l(line) loop
    if jsonb_typeof(v_line) <> 'object' then
      return false;
    end if;
    if (select count(*) from jsonb_object_keys(v_line)) <> 4
      or jsonb_typeof(v_line->'field') is distinct from 'string' or char_length(v_line->>'field') not between 1 and 60
      or jsonb_typeof(v_line->'name') is distinct from 'string' or char_length(v_line->>'name') not between 1 and 60
      or jsonb_typeof(v_line->'quantity') is distinct from 'number' or (v_line->>'quantity') !~ '^[1-9][0-9]{0,2}$'
      or jsonb_typeof(v_line->'unitPence') is distinct from 'number'
      or (case when (v_line->>'unitPence') ~ '^(0|[1-9][0-9]{0,4})$' then (v_line->>'unitPence')::integer > 50000 else true end) then
      return false;
    end if;
  end loop;
  return true;
end $$;

-- `source` says what wrote the tab: the app today, a till file or a till link
-- later. `revision` goes up by one with every change. `open_key` is the key of
-- the attempt that opened the tab, and `change_keys` holds the keys of its
-- latest 32 changes, so an attempt that is sent twice is written once.
create table public.pub_tabs (
  id uuid primary key default gen_random_uuid(),
  venue_id text not null check (char_length(venue_id) between 1 and 120),
  written_by uuid not null references auth.users (id) on delete cascade,
  label text not null check (char_length(label) between 1 and 24),
  status text not null default 'open' check (status in ('open', 'closed', 'void')),
  source text not null default 'app' check (source in ('app')),
  lines jsonb not null default '[]' check (public.pub_tab_lines_valid(lines)),
  revision integer not null default 0 check (revision >= 0),
  open_key uuid not null,
  change_keys uuid[] not null default '{}' check (cardinality(change_keys) <= 32),
  opened_at timestamptz not null default now(),
  closed_at timestamptz,
  unique (venue_id, written_by, open_key),
  check ((status = 'open') = (closed_at is null))
);
create index pub_tabs_written_by_idx on public.pub_tabs (written_by);
create index pub_tabs_venue_status_closed_idx on public.pub_tabs (venue_id, status, closed_at);

alter table public.pub_tabs enable row level security;
create policy pub_tabs_client_deny on public.pub_tabs
  as restrictive for all to anon, authenticated using (false) with check (false);
revoke all on public.pub_tabs from public, anon, authenticated, service_role;
grant select on public.pub_tabs to service_role;

-- The one way to open a tab. A pub keeps at most `p_max` tabs open, or 80 when
-- no limit is given. `p_venue_ids` holds every id the pub has been stored
-- under, and `p_writers` the accounts that run it now: only their open tabs
-- count. `p_key` is made once for each attempt: a second call with a key the
-- pub's tabs already hold answers that tab as it stands and opens nothing. The
-- tab comes back, or no row when the pub is full.
create function public.open_pub_tab(
  p_venue_id text, p_venue_ids text[], p_writers uuid[], p_written_by uuid, p_label text, p_max integer, p_key uuid
) returns setof public.pub_tabs
language plpgsql security definer set search_path = '' as $$
begin
  if (p_venue_id = any (p_venue_ids)) is not true or (p_written_by = any (p_writers)) is not true or p_key is null then
    return;
  end if;
  -- One pub opens one tab at a time, under any id the pub has had.
  perform pg_advisory_xact_lock(hashtextextended(p_venue_ids[1], 341));
  return query select t.* from public.pub_tabs t
    where t.venue_id = any (p_venue_ids) and t.written_by = any (p_writers) and t.open_key = p_key;
  if found then
    return;
  end if;
  if (select count(*) from public.pub_tabs t
      where t.venue_id = any (p_venue_ids) and t.written_by = any (p_writers) and t.status = 'open') >= coalesce(p_max, 80) then
    return;
  end if;
  return query
    insert into public.pub_tabs as t (venue_id, written_by, label, open_key)
    values (p_venue_id, p_written_by, p_label, p_key)
    returning t.*;
end $$;

-- The one way to change a tab: new lines, a close or a void. Only an open tab
-- changes, and only for the caller that read its latest revision. `closed` and
-- `void` are final. The answer is null when the pub holds no such tab, and
-- otherwise { outcome, tab }, where `tab` is the row as it stands:
--   saved     the change was written.
--   repeated  this attempt's key is one the tab already took. Nothing is
--             written again, whatever came after it, so a retry after a lost
--             reply never adds a round twice.
--   conflict  the tab was not open, or another change came first. Nothing is
--             written. So two phones on one tab never lose a round: the second
--             one gets the current tab back.
-- `p_lines` is read only when the tab stays open.
create function public.change_pub_tab(
  p_venue_ids text[], p_writers uuid[], p_id uuid, p_revision integer, p_status text, p_lines jsonb, p_key uuid
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_tab public.pub_tabs;
begin
  if p_key is null then
    raise exception 'a change to a tab needs the key of its attempt';
  end if;
  select * into v_tab from public.pub_tabs t
    where t.id = p_id and t.venue_id = any (p_venue_ids) and t.written_by = any (p_writers)
    for update;
  if not found then
    return null;
  end if;
  if p_key = any (v_tab.change_keys) then
    return jsonb_build_object('outcome', 'repeated', 'tab', to_jsonb(v_tab));
  end if;
  if v_tab.status <> 'open' or v_tab.revision is distinct from p_revision then
    return jsonb_build_object('outcome', 'conflict', 'tab', to_jsonb(v_tab));
  end if;
  update public.pub_tabs t set
    status = p_status,
    lines = case when p_status = 'open' then p_lines else t.lines end,
    revision = t.revision + 1,
    change_keys = (t.change_keys || p_key)[greatest(cardinality(t.change_keys) - 30, 1):],
    closed_at = case when p_status = 'open' then null else now() end
    where t.id = p_id
    returning t.* into v_tab;
  return jsonb_build_object('outcome', 'saved', 'tab', to_jsonb(v_tab));
end $$;

revoke all on function public.pub_tab_lines_valid(jsonb) from public, anon, authenticated;
revoke all on function public.open_pub_tab(text, text[], uuid[], uuid, text, integer, uuid) from public, anon, authenticated;
revoke all on function public.change_pub_tab(text[], uuid[], uuid, integer, text, jsonb, uuid) from public, anon, authenticated;
grant execute on function public.open_pub_tab(text, text[], uuid[], uuid, text, integer, uuid) to service_role;
grant execute on function public.change_pub_tab(text[], uuid[], uuid, integer, text, jsonb, uuid) to service_role;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'posthog_reader') then
    revoke all on public.pub_tabs from posthog_reader;
    revoke all on function public.pub_tab_lines_valid(jsonb) from posthog_reader;
    revoke all on function public.open_pub_tab(text, text[], uuid[], uuid, text, integer, uuid) from posthog_reader;
    revoke all on function public.change_pub_tab(text[], uuid[], uuid, integer, text, jsonb, uuid) from posthog_reader;
  end if;
end $$;

commit;
