-- The short list of what a pub keeps in stock: its par and its latest count.
-- Apply only on the captain's instruction.
--
-- These rows are one pub's private figures. No browser role, export view or
-- public page reads them. No row holds a supplier's phone number, email or
-- address.
--
-- Each row records the account that wrote it in `written_by`. The app reads a
-- row only while that account is a verified operator of the pub, so a later
-- operator of the same pub never reads an earlier operator's list. A revoke
-- hides the rows and deletes none. `written_by` is part of the unique key, so
-- lines of two operators never meet in one constraint. Nothing else names a person.
--
-- THE ROWS LEAVE WITH THE ACCOUNT. `written_by` keys to the auth user with ON
-- DELETE CASCADE, so deleting an account deletes every line it wrote.
begin;

-- `par_tenths` and `count_tenths` are packs in tenths: 25 is two and a half.
-- `line_key` is the name and pack in lower case, so one product is one line.
-- `tied` marks a line the pub must buy from its landlord.
create table public.pub_stock_lines (
  id uuid primary key default gen_random_uuid(),
  venue_id text not null check (char_length(venue_id) between 1 and 120),
  written_by uuid not null references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  supplier text not null check (char_length(supplier) between 1 and 80),
  pack text not null check (char_length(pack) between 1 and 40),
  line_key text not null check (char_length(line_key) between 3 and 170),
  par_tenths integer not null check (par_tenths between 1 and 9990),
  tied boolean not null default false,
  count_tenths integer check (count_tenths between 0 and 9990),
  counted_at timestamptz,
  created_at timestamptz not null default now(),
  unique (venue_id, line_key, written_by),
  check ((count_tenths is null) = (counted_at is null))
);
create index pub_stock_lines_written_by_idx on public.pub_stock_lines (written_by);

alter table public.pub_stock_lines enable row level security;
create policy pub_stock_lines_client_deny on public.pub_stock_lines
  as restrictive for all to anon, authenticated using (false) with check (false);
revoke all on public.pub_stock_lines from public, anon, authenticated, service_role;
grant select, update, delete on public.pub_stock_lines to service_role;

-- The one way to add a line. A pub keeps at most `p_max` lines, and one product
-- once. `p_venue_ids` holds every id the pub has been stored under, and
-- `p_writers` the accounts that run it now: only their lines count and only
-- their lines stop a second copy. `p_lines` is a list of
-- { name, supplier, pack, line_key, par_tenths, tied }, added in its order
-- until the list is full. The rows added come back.
create function public.add_pub_stock_lines(
  p_venue_id text, p_venue_ids text[], p_writers uuid[], p_written_by uuid, p_lines jsonb, p_max integer
) returns setof public.pub_stock_lines
language plpgsql security definer set search_path = '' as $$
declare
  v_room integer;
begin
  if p_venue_id is null or not (p_venue_id = any (p_venue_ids))
    or p_written_by is null or not (p_written_by = any (p_writers)) then
    return;
  end if;
  -- One pub's list grows one request at a time, under any id the pub has had.
  perform pg_advisory_xact_lock(hashtextextended(p_venue_ids[1], 333));
  select p_max - count(*) into v_room from public.pub_stock_lines s
    where s.venue_id = any (p_venue_ids) and s.written_by = any (p_writers);
  return query
    insert into public.pub_stock_lines as s (venue_id, written_by, name, supplier, pack, line_key, par_tenths, tied)
    select p_venue_id, p_written_by, f.name, f.supplier, f.pack, f.line_key, f.par_tenths, f.tied
    from (
      select distinct on (l.line->>'line_key')
        l.line->>'name' as name, l.line->>'supplier' as supplier, l.line->>'pack' as pack, l.line->>'line_key' as line_key,
        (l.line->>'par_tenths')::integer as par_tenths, (l.line->>'tied')::boolean as tied, l.place
      from jsonb_array_elements(p_lines) with ordinality as l(line, place)
      where not exists (select 1 from public.pub_stock_lines h
        where h.venue_id = any (p_venue_ids) and h.written_by = any (p_writers) and h.line_key = l.line->>'line_key')
      order by l.line->>'line_key', l.place
    ) f
    order by f.place
    limit greatest(v_room, 0)
    returning s.*;
end $$;

-- Serialize edits with additions across all current operators of a pub.
create function public.edit_pub_stock_line(p_id uuid, p_venue_ids text[], p_writers uuid[], p_line jsonb)
returns text language plpgsql security invoker set search_path = '' as $$
declare
  new_key text := p_line->>'line_key';
begin
  perform pg_advisory_xact_lock(hashtextextended(p_venue_ids[1], 333));
  if exists (select 1 from public.pub_stock_lines where venue_id = any(p_venue_ids)
      and written_by = any(p_writers) and id <> p_id and line_key = new_key) then
    return 'duplicate';
  end if;
  update public.pub_stock_lines set
    name = p_line->>'name', pack = p_line->>'pack', supplier = p_line->>'supplier',
    par_tenths = (p_line->>'par_tenths')::integer, tied = (p_line->>'tied')::boolean,
    count_tenths = case when line_key = new_key then count_tenths end,
    counted_at = case when line_key = new_key then counted_at end,
    line_key = new_key
  where id = p_id and venue_id = any(p_venue_ids) and written_by = any(p_writers);
  if found then return 'saved'; end if;
  return 'missing';
end $$;

revoke all on function public.edit_pub_stock_line(uuid, text[], uuid[], jsonb) from public, anon, authenticated;
grant execute on function public.edit_pub_stock_line(uuid, text[], uuid[], jsonb) to service_role;
revoke all on function public.add_pub_stock_lines(text, text[], uuid[], uuid, jsonb, integer) from public, anon, authenticated;
grant execute on function public.add_pub_stock_lines(text, text[], uuid[], uuid, jsonb, integer) to service_role;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'posthog_reader') then
    revoke all on public.pub_stock_lines from posthog_reader;
    revoke all on function public.edit_pub_stock_line(uuid, text[], uuid[], jsonb) from posthog_reader;
    revoke all on function public.add_pub_stock_lines(text, text[], uuid[], uuid, jsonb, integer) from posthog_reader;
  end if;
end $$;

commit;
