-- Every change to what a pub holds in stock: a count, a delivery, waste, a
-- sale or a correction. Rows are only ever added.
-- Apply only on the captain's instruction, after 0333.
--
-- These rows are one pub's private figures. No browser role, export view or
-- public page reads them. A row names a product and no drinker.
--
-- A MOVE BELONGS TO ITS LINE, NOT TO ITS WRITER. A pub reads a move while it
-- reads the line in `pub_stock_lines`, and the line keeps the `written_by`
-- rule of 0333. So a later operator of the same pub reads none of an earlier
-- operator's moves, because their lines are new rows. A move leaves only with
-- its line (ON DELETE CASCADE).
--
-- `written_by` is the staff account that recorded the move. When that person
-- stops running the pub the move stays. When that account is deleted the
-- column goes null (ON DELETE SET NULL): the name leaves, and what the pub
-- holds does not change.
begin;

-- The line's own anchor: the `seq` of its last `count` move. What the line
-- holds is `count_tenths` plus its moves after this one, so no reading
-- depends on who wrote the count.
alter table public.pub_stock_lines add column counted_seq bigint;

-- `tenths` is packs in tenths. For a count it is the amount counted. For the
-- rest it is the change: a delivery adds, waste and a sale take away. A sale
-- may be a part of a tenth, because one pint is about a hundredth of a keg.
-- `seq` is the order the moves happened in. `order_id` is the supplier order a
-- delivery came from. `key` names the attempt that made the move: a second
-- move with the same key on the same line is the same attempt sent again, and
-- is not booked twice.
create table public.pub_stock_moves (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,
  line_id uuid not null references public.pub_stock_lines (id) on delete cascade,
  written_by uuid references auth.users (id) on delete set null,
  kind text not null check (kind in ('count', 'delivery', 'waste', 'sale', 'correction')),
  tenths numeric(8, 3) not null check (tenths between -9990 and 9990),
  order_id uuid,
  note text check (char_length(note) between 1 and 120),
  key text check (key ~ '^[A-Za-z0-9:._-]{8,120}$'),
  created_at timestamptz not null default now(),
  check (case kind when 'count' then tenths >= 0 when 'delivery' then tenths > 0 when 'correction' then tenths <> 0 else tenths < 0 end),
  check (order_id is null or kind = 'delivery'),
  check (kind = 'count' or key is not null)
);
create unique index pub_stock_moves_line_idx on public.pub_stock_moves (line_id, seq);
create index pub_stock_moves_written_by_idx on public.pub_stock_moves (written_by);
create unique index pub_stock_moves_key_idx on public.pub_stock_moves (line_id, key) where key is not null;
-- One order delivers a line once.
create unique index pub_stock_moves_order_line_idx on public.pub_stock_moves (order_id, line_id) where order_id is not null;

alter table public.pub_stock_moves enable row level security;
create policy pub_stock_moves_client_deny on public.pub_stock_moves
  as restrictive for all to anon, authenticated using (false) with check (false);
revoke all on public.pub_stock_moves from public, anon, authenticated, service_role;
grant select on public.pub_stock_moves to service_role;

-- The one way to save a count. It adds the `count` move and sets the line's
-- last count and its anchor together. The new move's `seq` comes back. Null
-- when the pub reads no such line.
-- `p_only_uncounted` saves the count only when the line has none: a line that
-- already has a count changes nothing, gets no move, and -1 comes back.
-- `p_seen` is the last move the caller read for the line: when a later move
-- exists the count is not saved and 0 comes back, so a count made on an old
-- screen cannot drop a delivery.
-- One pub's stock changes one request at a time, under any id the pub has had.
create function public.count_pub_stock_line(
  p_venue_id text, p_venue_ids text[], p_writers uuid[], p_written_by uuid, p_line_id uuid, p_tenths integer,
  p_seen bigint default null, p_only_uncounted boolean default false
) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  v_seq bigint;
  v_counted boolean;
begin
  if (p_venue_id = any (p_venue_ids)) is not true or (p_written_by = any (p_writers)) is not true then
    return null;
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_venue_ids[1], 340));
  select s.count_tenths is not null into v_counted from public.pub_stock_lines s
    where s.id = p_line_id and s.venue_id = any (p_venue_ids) and s.written_by = any (p_writers);
  if v_counted is null then
    return null;
  end if;
  if p_only_uncounted and v_counted then
    return -1;
  end if;
  if p_seen is not null and exists (select 1 from public.pub_stock_moves m where m.line_id = p_line_id and m.seq > p_seen) then
    return 0;
  end if;
  insert into public.pub_stock_moves (line_id, written_by, kind, tenths)
    values (p_line_id, p_written_by, 'count', p_tenths) returning seq into v_seq;
  update public.pub_stock_lines s set count_tenths = p_tenths, counted_at = now(), counted_seq = v_seq where s.id = p_line_id;
  return v_seq;
end $$;

-- The one way to add any other move. `p_moves` is a list of
-- { line_id, line_key, kind, tenths, order_id, note, key }. A move names its
-- line by `line_id`, or by `line_key` alone when the caller knows only the
-- product: then it goes to the pub's oldest line of that product. A move is
-- booked only for a line the pub reads now, and never a `count`. A move whose
-- key the line already holds is the same attempt sent again and is not booked
-- twice. The answer is how many of the moves the pub holds, booked now or
-- before, so a repeat answers what the first try answered.
create function public.append_pub_stock_moves(
  p_venue_id text, p_venue_ids text[], p_writers uuid[], p_written_by uuid, p_moves jsonb
) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_held integer;
begin
  if (p_venue_id = any (p_venue_ids)) is not true or (p_written_by = any (p_writers)) is not true then
    return 0;
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_venue_ids[1], 340));
  with wanted as materialized (
    select distinct on (m.place) s.id as line_id, m.move, m.place
    from jsonb_array_elements(p_moves) with ordinality as m(move, place)
    join public.pub_stock_lines s
      on s.venue_id = any (p_venue_ids) and s.written_by = any (p_writers)
      and case when m.move->>'line_id' is null then s.line_key = m.move->>'line_key' else s.id::text = m.move->>'line_id' end
    where m.move->>'kind' <> 'count'
    order by m.place, s.created_at, s.id
  ), booked as (
    insert into public.pub_stock_moves (line_id, written_by, kind, tenths, order_id, note, key)
      select w.line_id, p_written_by, w.move->>'kind', (w.move->>'tenths')::numeric, (w.move->>'order_id')::uuid,
        w.move->>'note', w.move->>'key'
      from wanted w order by w.place
      on conflict (line_id, key) where key is not null do nothing
  )
  select count(*) into v_held from wanted;
  return v_held;
end $$;

-- For each line the pub reads: its last count, when that was, the sum of its
-- moves after that count, and its newest move. One statement reads them, so a
-- count saved at the same moment cannot split them. lib/pubStock.ts
-- `movedSinceCount` is the same rule, and the migration proof holds the two equal.
create function public.pub_stock_moved(p_venue_ids text[], p_writers uuid[])
returns table (line_id uuid, count_tenths integer, counted_at timestamptz, moved numeric, last_move bigint)
language sql stable set search_path = '' as $$
  select s.id, s.count_tenths, s.counted_at,
    coalesce((select sum(m.tenths) from public.pub_stock_moves m
      where m.line_id = s.id and m.kind <> 'count' and m.seq > coalesce(s.counted_seq, 0)), 0),
    coalesce((select max(m.seq) from public.pub_stock_moves m where m.line_id = s.id), 0)
  from public.pub_stock_lines s
  where s.venue_id = any (p_venue_ids) and s.written_by = any (p_writers)
$$;

revoke all on function public.count_pub_stock_line(text, text[], uuid[], uuid, uuid, integer, bigint, boolean) from public, anon, authenticated;
revoke all on function public.append_pub_stock_moves(text, text[], uuid[], uuid, jsonb) from public, anon, authenticated;
revoke all on function public.pub_stock_moved(text[], uuid[]) from public, anon, authenticated;
grant execute on function public.count_pub_stock_line(text, text[], uuid[], uuid, uuid, integer, bigint, boolean) to service_role;
grant execute on function public.append_pub_stock_moves(text, text[], uuid[], uuid, jsonb) to service_role;
grant execute on function public.pub_stock_moved(text[], uuid[]) to service_role;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'posthog_reader') then
    revoke all on public.pub_stock_moves from posthog_reader;
    revoke all on function public.count_pub_stock_line(text, text[], uuid[], uuid, uuid, integer, bigint, boolean) from posthog_reader;
    revoke all on function public.append_pub_stock_moves(text, text[], uuid[], uuid, jsonb) from posthog_reader;
    revoke all on function public.pub_stock_moved(text[], uuid[]) from posthog_reader;
  end if;
end $$;

commit;
