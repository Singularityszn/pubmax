-- Every change to what a pub holds in stock: a count, a delivery, waste, a
-- sale or a correction. Rows are only ever added.
-- Apply only on the captain's instruction, after 0333.
--
-- These rows are one pub's private figures. No browser role, export view or
-- public page reads them. A row names a product and no drinker.
--
-- Each row records the account that wrote it in `written_by`. The app reads a
-- row only while that account is a verified operator of the pub, so a later
-- operator of the same pub never reads an earlier operator's moves.
--
-- THE ROWS LEAVE WITH THE ACCOUNT. `written_by` keys to the auth user with ON
-- DELETE CASCADE, so deleting an account deletes every move it wrote. What
-- the pub holds may then be off until its next count.
begin;

-- `tenths` is packs in tenths. For a count it is the amount counted. For the
-- rest it is the change: a delivery adds, waste and a sale take away. A sale
-- may be a part of a tenth, because one pint is about a hundredth of a keg.
-- `seq` is the order the moves happened in. `line_key` is the line's key in
-- `pub_stock_lines`. `order_id` is the supplier order a delivery came from.
create table public.pub_stock_moves (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,
  venue_id text not null check (char_length(venue_id) between 1 and 120),
  written_by uuid not null references auth.users (id) on delete cascade,
  line_key text not null check (char_length(line_key) between 3 and 170),
  kind text not null check (kind in ('count', 'delivery', 'waste', 'sale', 'correction')),
  tenths numeric(8, 3) not null check (tenths between -9990 and 9990),
  order_id uuid,
  note text check (char_length(note) between 1 and 120),
  created_at timestamptz not null default now(),
  check (case kind when 'count' then tenths >= 0 when 'delivery' then tenths > 0 when 'correction' then tenths <> 0 else tenths < 0 end),
  check (order_id is null or kind = 'delivery')
);
create index pub_stock_moves_line_idx on public.pub_stock_moves (venue_id, line_key, seq);
create index pub_stock_moves_written_by_idx on public.pub_stock_moves (written_by);
-- One order delivers a line once.
create unique index pub_stock_moves_order_line_idx on public.pub_stock_moves (order_id, line_key) where order_id is not null;

alter table public.pub_stock_moves enable row level security;
create policy pub_stock_moves_client_deny on public.pub_stock_moves
  as restrictive for all to anon, authenticated using (false) with check (false);
revoke all on public.pub_stock_moves from public, anon, authenticated, service_role;
grant select on public.pub_stock_moves to service_role;

-- The one way to save a count. It sets the line's last count and adds the
-- `count` move together. False when the pub reads no such line.
create function public.count_pub_stock_line(
  p_venue_id text, p_venue_ids text[], p_writers uuid[], p_written_by uuid, p_line_id uuid, p_tenths integer
) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_key text;
begin
  if p_venue_id is null or not (p_venue_id = any (p_venue_ids))
    or p_written_by is null or not (p_written_by = any (p_writers)) then
    return false;
  end if;
  update public.pub_stock_lines s set count_tenths = p_tenths, counted_at = now()
    where s.id = p_line_id and s.venue_id = any (p_venue_ids) and s.written_by = any (p_writers)
    returning s.line_key into v_key;
  if v_key is null then
    return false;
  end if;
  insert into public.pub_stock_moves (venue_id, written_by, line_key, kind, tenths)
    values (p_venue_id, p_written_by, v_key, 'count', p_tenths);
  return true;
end $$;

-- The one way to add any other move. `p_moves` is a list of
-- { line_key, kind, tenths, order_id, note }. A move is added only for a line
-- the pub reads now, and never a `count`. The number added comes back.
create function public.append_pub_stock_moves(
  p_venue_id text, p_venue_ids text[], p_writers uuid[], p_written_by uuid, p_moves jsonb
) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_added integer;
begin
  if p_venue_id is null or not (p_venue_id = any (p_venue_ids))
    or p_written_by is null or not (p_written_by = any (p_writers)) then
    return 0;
  end if;
  insert into public.pub_stock_moves (venue_id, written_by, line_key, kind, tenths, order_id, note)
    select p_venue_id, p_written_by, m.move->>'line_key', m.move->>'kind', (m.move->>'tenths')::numeric,
      (m.move->>'order_id')::uuid, m.move->>'note'
    from jsonb_array_elements(p_moves) with ordinality as m(move, place)
    where m.move->>'kind' <> 'count'
      and exists (select 1 from public.pub_stock_lines s
        where s.venue_id = any (p_venue_ids) and s.written_by = any (p_writers) and s.line_key = m.move->>'line_key')
    order by m.place;
  get diagnostics v_added = row_count;
  return v_added;
end $$;

-- For each line the pub reads: its last count, when that was, and the sum of
-- its moves after that count. One statement reads them, so a count saved at
-- the same moment cannot split them. lib/pubStock.ts `movedSinceCount` is the
-- same rule, and the migration proof holds the two equal.
create function public.pub_stock_moved(p_venue_ids text[], p_writers uuid[])
returns table (line_id uuid, count_tenths integer, counted_at timestamptz, moved numeric)
language sql stable set search_path = '' as $$
  select s.id, s.count_tenths, s.counted_at, coalesce((
    select sum(m.tenths) from public.pub_stock_moves m
    where m.venue_id = any (p_venue_ids) and m.written_by = any (p_writers) and m.line_key = s.line_key and m.kind <> 'count'
      and m.seq > coalesce((select max(c.seq) from public.pub_stock_moves c
        where c.venue_id = any (p_venue_ids) and c.written_by = any (p_writers) and c.line_key = s.line_key and c.kind = 'count'), 0)
  ), 0)
  from public.pub_stock_lines s
  where s.venue_id = any (p_venue_ids) and s.written_by = any (p_writers)
$$;

revoke all on function public.count_pub_stock_line(text, text[], uuid[], uuid, uuid, integer) from public, anon, authenticated;
revoke all on function public.append_pub_stock_moves(text, text[], uuid[], uuid, jsonb) from public, anon, authenticated;
revoke all on function public.pub_stock_moved(text[], uuid[]) from public, anon, authenticated;
grant execute on function public.count_pub_stock_line(text, text[], uuid[], uuid, uuid, integer) to service_role;
grant execute on function public.append_pub_stock_moves(text, text[], uuid[], uuid, jsonb) to service_role;
grant execute on function public.pub_stock_moved(text[], uuid[]) to service_role;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'posthog_reader') then
    revoke all on public.pub_stock_moves from posthog_reader;
    revoke all on function public.count_pub_stock_line(text, text[], uuid[], uuid, uuid, integer) from posthog_reader;
    revoke all on function public.append_pub_stock_moves(text, text[], uuid[], uuid, jsonb) from posthog_reader;
    revoke all on function public.pub_stock_moved(text[], uuid[]) from posthog_reader;
  end if;
end $$;

commit;
