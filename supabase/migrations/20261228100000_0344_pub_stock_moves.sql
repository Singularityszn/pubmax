-- Every change to what a pub holds in stock: a count, a delivery, waste, a
-- sale or a correction. A row is never changed. It is removed only with its
-- line, or when its line becomes another product or pack.
-- Apply only on the captain's instruction, after 0333, AND ONLY AFTER THE CODE
-- THAT CAME WITH THIS FILE IS DEPLOYED. Code from before it saves a count
-- with a direct update. The trigger below refuses that, so with this file
-- applied first every count would answer 503 until the deploy. The new code
-- is safe on a database without this file: it reads as before the record.
--
-- These rows are one pub's private figures. No browser role, export view or
-- public page reads them. A row names a product and no drinker.
--
-- A MOVE BELONGS TO ITS LINE, NOT TO ITS WRITER. A pub reads a move while it
-- reads the line in `pub_stock_lines`, and the line keeps the `written_by`
-- rule of 0333: the pub reads a line while the account that keeps it is one
-- of its verified operators. So THE PUB'S CURRENT STAFF READ THE WHOLE RECORD
-- OF EACH LINE THAT ONE OF THEM KEEPS, whoever wrote an entry: the counts, the
-- deliveries, the waste and each note. That includes the entries of a person
-- who no longer runs the pub. A new operator reads none of a line's record
-- only when no keeper of that line still runs the pub. A move leaves with its
-- line (ON DELETE CASCADE), or when the line becomes another product or pack.
--
-- `written_by` is the staff account that recorded the move. No read gives it
-- to a screen. When that person stops running the pub the move stays. When
-- that account is deleted the column goes null (ON DELETE SET NULL): the
-- account leaves the move, and what the pub holds does not change.
begin;

-- The line's own anchor: the `seq` of its last `count` move. What the line
-- holds is `count_tenths` plus its moves after this one, so no reading
-- depends on who wrote the count.
alter table public.pub_stock_lines add column counted_seq bigint;

-- A COUNT IS SAVED ONLY WITH ITS ANCHOR. A direct update of a line's count
-- that leaves `counted_seq` where it was would add the moves since the older
-- count to the new one, so it raises. Code from before this migration saves a
-- count that way: it gets an error, never a wrong figure. A count that is
-- cleared, as a rename does, clears the anchor with it.
create function public.pub_stock_line_count_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.count_tenths is null then
    new.counted_seq := null;
  elsif (new.count_tenths, new.counted_at) is distinct from (old.count_tenths, old.counted_at)
    and new.counted_seq is not distinct from old.counted_seq then
    raise exception 'A count is saved only by count_pub_stock_line.' using errcode = '55000';
  end if;
  return new;
end $$;
create trigger pub_stock_lines_count_guard before update on public.pub_stock_lines
  for each row execute function public.pub_stock_line_count_guard();

-- `tenths` is packs in tenths. For a count it is the amount counted. For the
-- rest it is the change: a delivery adds and waste takes away. A sale takes
-- away, and A SALE ABOVE ZERO IS A RETURNED SALE: a drink that came off a tab
-- goes back on its line as a sale, not as a correction. So every move a tab
-- makes is a sale, and a correction is a person's own. A correction is either
-- sign too. No route books a sale: the hand route takes a delivery and waste.
-- A MOVE HOLDS SIX DECIMALS. A sale is the exact pour, a part of a tenth: one
-- pint is 0.113636 tenths of an 11 gallon keg. At three decimals each pint
-- would book 0.114, and 200 of them drift by more than half a pint. A count,
-- a delivery by hand and waste are whole tenths, which the route holds. The
-- sum in `pub_stock_moved` keeps the six decimals. lib/pubStock.ts
-- `onHandTenths` rounds what a line holds to a whole tenth for the screen.
-- `seq` is the order the moves happened in. `order_id` is the supplier order a
-- delivery came from. `key` names the attempt that made the move: a second
-- move with the same key on the same line is the same attempt sent again, and
-- is not booked twice. A key that starts `order:` is the delivery of that
-- order and of no other move, so one order delivers a line once. A key that
-- starts `count:` is a count's and no other move's, so a count sent again
-- never meets the key of a delivery. A count with no key is a first count
-- from a sheet, which its own rule books once.
create table public.pub_stock_moves (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,
  line_id uuid not null references public.pub_stock_lines (id) on delete cascade,
  written_by uuid references auth.users (id) on delete set null,
  kind text not null check (kind in ('count', 'delivery', 'waste', 'sale', 'correction')),
  tenths numeric(10, 6) not null check (tenths between -9990 and 9990),
  order_id uuid,
  note text check (char_length(note) between 1 and 120),
  key text check (key ~ '^[A-Za-z0-9:._-]{8,120}$'),
  created_at timestamptz not null default now(),
  check (case kind when 'count' then tenths >= 0 when 'delivery' then tenths > 0 when 'waste' then tenths < 0 else tenths <> 0 end),
  check (order_id is null or kind = 'delivery'),
  check (kind = 'count' or key is not null),
  check (case when order_id is null then key is null or key not like 'order:%' else key = 'order:' || order_id::text end),
  check (key is null or (kind = 'count') = (key like 'count:%'))
);
create unique index pub_stock_moves_line_idx on public.pub_stock_moves (line_id, seq);
create index pub_stock_moves_written_by_idx on public.pub_stock_moves (written_by);
create unique index pub_stock_moves_key_idx on public.pub_stock_moves (line_id, key) where key is not null;
-- A day's moves are read by line and time. Each drink on a tab is a move, so a line's record grows by hundreds a
-- day, and a read of one day must not walk the whole record of each line.
create index pub_stock_moves_line_time_idx on public.pub_stock_moves (line_id, created_at);

alter table public.pub_stock_moves enable row level security;
create policy pub_stock_moves_client_deny on public.pub_stock_moves
  as restrictive for all to anon, authenticated using (false) with check (false);
revoke all on public.pub_stock_moves from public, anon, authenticated, service_role;
grant select on public.pub_stock_moves to service_role;

-- A LINE THAT BECOMES ANOTHER PRODUCT OR PACK STARTS ITS RECORD AGAIN. An
-- edit that changes `line_key` clears the count (0333). The deliveries and
-- waste of the old product would then read as the new product's, so they are
-- removed in the same transaction. The update holds the line's row lock, and
-- every function that adds a move takes that lock first, so no move is added
-- while they go. The function runs as its owner, because the server role
-- holds no delete grant on the moves.
create function public.pub_stock_line_key_changed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.pub_stock_moves m where m.line_id = new.id;
  return null;
end $$;
create trigger pub_stock_lines_key_changed after update on public.pub_stock_lines
  for each row when (old.line_key is distinct from new.line_key) execute function public.pub_stock_line_key_changed();

-- The one way to save a count. It adds the `count` move and sets the line's
-- last count and its anchor together. The new move's `seq` comes back. Null
-- when the pub reads no such line.
-- `p_line_key` is the product and pack the caller counted. A line that was
-- renamed to another product or pack is no such line, so a count never lands
-- on it. This is the same rule as the direct count of 0333, which matched
-- the line's key.
-- `p_only_uncounted` saves the count only when the line has none: a line that
-- already has a count changes nothing, gets no move, and -1 comes back.
-- `p_seen` is the last move the caller read for the line: when a later move
-- that is not a sale exists the count is not saved and 0 comes back, so a
-- count made on an old screen cannot drop a delivery.
-- `p_key` names the attempt, as `count:` and 8 or more letters, digits and
-- `._-`. THE LINE BOOKS A COUNT ONCE FOR EACH KEY. A key the line already
-- holds is the same attempt sent again: nothing is written, and the line's
-- newest move comes back, as for a count that saved. This comes before every
-- other rule, so a count that saved and whose answer was lost answers "saved"
-- on the next try, whatever moved since. So an answer of 0 always means that
-- nothing was saved. A line that became another product lost its moves and
-- their keys: a key sent again after that is a new count.
-- A first count from a sheet (p_only_uncounted and p_seen = 0) requires
-- an untouched line, including sales. Check this while holding the line lock.
-- A SALE DOES NOT MAKE A MANUAL COUNT STALE. Every drink on a tab is a sale on its
-- line, so on a busy line a move lands after each drink, and a count that a
-- sale refused could never be saved during service. A count is what the
-- person saw in the cellar: it books over the sales before it, as any count
-- does. A returned sale is a sale, so it does not make a count stale either.
-- ONE LINE CHANGES ONE REQUEST AT A TIME: every function that adds a move
-- locks the line's row first. So a count reads every move that was saved
-- before it, whatever list of the pub's ids the caller sent.
create function public.count_pub_stock_line(
  p_venue_id text, p_venue_ids text[], p_writers uuid[], p_written_by uuid, p_line_id uuid, p_line_key text, p_tenths integer,
  p_seen bigint default null, p_only_uncounted boolean default false, p_key text default null
) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  v_seq bigint;
  v_counted boolean;
begin
  if (p_venue_id = any (p_venue_ids)) is not true or (p_written_by = any (p_writers)) is not true then
    return null;
  end if;
  select s.count_tenths is not null into v_counted from public.pub_stock_lines s
    where s.id = p_line_id and s.line_key = p_line_key and s.venue_id = any (p_venue_ids) and s.written_by = any (p_writers)
    for update;
  if not found then
    return null;
  end if;
  if p_key is not null and exists (select 1 from public.pub_stock_moves m where m.line_id = p_line_id and m.key = p_key) then
    return (select max(m.seq) from public.pub_stock_moves m where m.line_id = p_line_id);
  end if;
  if p_only_uncounted and v_counted then
    return -1;
  end if;
  if p_seen is not null and exists (select 1 from public.pub_stock_moves m where m.line_id = p_line_id and m.seq > p_seen and (p_only_uncounted or m.kind <> 'sale')) then
    return 0;
  end if;
  insert into public.pub_stock_moves (line_id, written_by, kind, tenths, key)
    values (p_line_id, p_written_by, 'count', p_tenths, p_key) returning seq into v_seq;
  update public.pub_stock_lines s set count_tenths = p_tenths, counted_at = now(), counted_seq = v_seq where s.id = p_line_id;
  return v_seq;
end $$;

-- The one way to add any other move. `p_moves` is a list of
-- { line_id, line_key, kind, tenths, order_id, note, key }. `line_key` is the
-- product and pack the caller means, and a move goes only to a line that is
-- that product and pack now: a move sent for a line that was renamed since is
-- not booked, as a count is not. With `line_id` it goes to that line. With
-- `line_key` alone it goes to the line of that product the pub uses, which is
-- the one counted last, and the oldest when none is counted. A move is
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
  -- Each line a move may go to, locked in one order, so two requests never wait on each other.
  with locked as materialized (
    select s.id, s.line_key, s.counted_at, s.created_at from public.pub_stock_lines s
    where s.venue_id = any (p_venue_ids) and s.written_by = any (p_writers)
      and exists (select 1 from jsonb_array_elements(p_moves) as m(move)
        where s.line_key = m.move->>'line_key' and (m.move->>'line_id' is null or s.id::text = m.move->>'line_id'))
    order by s.id for update
  ), wanted as materialized (
    select distinct on (m.place) s.id as line_id, m.move, m.place
    from jsonb_array_elements(p_moves) with ordinality as m(move, place)
    join locked s
      on s.line_key = m.move->>'line_key' and (m.move->>'line_id' is null or s.id::text = m.move->>'line_id')
    where m.move->>'kind' <> 'count'
    order by m.place, s.counted_at desc nulls last, s.created_at, s.id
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
-- moves after that count to six decimals, and its newest move. One statement reads them, so a
-- count saved at the same moment cannot split them. lib/pubStock.ts
-- `movedSinceCount` is the same rule, and the migration proof holds the two equal.
-- A LINE WITH NO COUNT HAS NO FIGURE, SO ITS MOVES ARE NOT READ: `moved` is 0
-- for it. Each drink on a tab is a move, so a sum for such a line would walk
-- its whole record on every read of the list and then be dropped.
create function public.pub_stock_moved(p_venue_ids text[], p_writers uuid[])
returns table (line_id uuid, count_tenths integer, counted_at timestamptz, moved numeric, last_move bigint,
  name text, supplier text, pack text, par_tenths integer, tied boolean)
language sql stable set search_path = '' as $$
  select s.id, s.count_tenths, s.counted_at,
    case when s.count_tenths is null then 0 else coalesce((select sum(m.tenths) from public.pub_stock_moves m
      where m.line_id = s.id and m.kind <> 'count' and m.seq > coalesce(s.counted_seq, 0)), 0) end,
    coalesce((select max(m.seq) from public.pub_stock_moves m where m.line_id = s.id), 0),
    s.name, s.supplier, s.pack, s.par_tenths, s.tied
  from public.pub_stock_lines s
  where s.venue_id = any (p_venue_ids) and s.written_by = any (p_writers)
$$;

revoke all on function public.pub_stock_line_count_guard() from public, anon, authenticated;
revoke all on function public.pub_stock_line_key_changed() from public, anon, authenticated;
revoke all on function public.count_pub_stock_line(text, text[], uuid[], uuid, uuid, text, integer, bigint, boolean, text) from public, anon, authenticated;
revoke all on function public.append_pub_stock_moves(text, text[], uuid[], uuid, jsonb) from public, anon, authenticated;
revoke all on function public.pub_stock_moved(text[], uuid[]) from public, anon, authenticated;
grant execute on function public.count_pub_stock_line(text, text[], uuid[], uuid, uuid, text, integer, bigint, boolean, text) to service_role;
grant execute on function public.append_pub_stock_moves(text, text[], uuid[], uuid, jsonb) to service_role;
grant execute on function public.pub_stock_moved(text[], uuid[]) to service_role;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'posthog_reader') then
    revoke all on public.pub_stock_moves from posthog_reader;
    revoke all on function public.pub_stock_line_count_guard() from posthog_reader;
    revoke all on function public.pub_stock_line_key_changed() from posthog_reader;
    revoke all on function public.count_pub_stock_line(text, text[], uuid[], uuid, uuid, text, integer, bigint, boolean, text) from posthog_reader;
    revoke all on function public.append_pub_stock_moves(text, text[], uuid[], uuid, jsonb) from posthog_reader;
    revoke all on function public.pub_stock_moved(text[], uuid[]) from posthog_reader;
  end if;
end $$;

commit;
