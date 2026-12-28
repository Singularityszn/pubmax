-- A drink leaves the pub's stock when it goes on a tab, in the same
-- transaction as the tab change.
-- Apply only on the captain's instruction, after 0344 (the stock ledger) and
-- 0345 (the tabs). DEPLOY THE CODE FIRST: before this file is applied the app
-- calls `change_pub_tab` and books no stock.
--
-- Stock leaves the cellar when the drink is poured, and that is when it goes
-- on the tab. So a count between the pour and the close is correct: the pour
-- is in the ledger before the count. There is no second write, no stamp and no
-- tab that still owes its stock.
--
-- WHAT THE LEDGER HOLDS FOR A TAB. Every move this file books carries a key
-- that starts `tab:<tab id>:<tab line>:`. `<tab line>` is the first 16
-- characters of the md5 of the line's drink and price, which is how a tab
-- tells its lines apart. The drinks of a tab line are numbered from the
-- oldest, 1 upward, and a drink that comes off is always the newest.
-- EVERY MOVE OF A TAB IS A `sale`, as 0344 asks: a sale never makes a count
-- stale, so a cellar count is not refused because the bar poured.
--   A round that goes on is a sale below zero with the key
--     tab:<tab id>:<tab line>:<first drink>-<last drink>:<attempt key>
--   A drink that comes off is a sale above zero, a returned sale, with the key
--     tab:<tab id>:<tab line>:<drinks the line holds after it>:<attempt key>
-- So each sale says which drinks it covers, and nothing else is stored to
-- know it. The ledger keeps one move for a stock line and a key, so an attempt
-- that arrives twice books once.
--
-- A sale is the pour alone. Draught loss is not in it: waste is what the pub
-- records by hand or what its next count shows.
--
-- SERVING WINS. A tab change that is valid is saved even when its stock
-- cannot be booked: the ledger raises, a figure is wrong, or a stock line
-- stays locked by another request for more than one second. The tab change
-- then stands under the same attempt key with no stock move, a repeat still
-- changes nothing, and the bar sees nothing. Stock between counts is an
-- estimate, and the pub's next count sets it right. A warning in the
-- database log says what happened.
--
-- A tab still holds no payment, no card data and nothing about a drinker. A
-- move names a product, the member of staff who made the tab change, and the
-- tab by its id.
--
-- THIS FILE ADDS ONE FUNCTION AND ONE INDEX and changes no column. The ledger
-- holds six decimals of a tenth itself (0344), so a pint, 0.113636 tenths of
-- an 11 gallon keg, is booked as it is, and a night of single pours equals
-- one large round.
begin;

do $$
begin
  if to_regclass('public.pub_stock_moves') is null
    or to_regprocedure('public.change_pub_tab(text[],uuid[],uuid,integer,text,jsonb,uuid)') is null then
    raise exception 'Apply 0344 (the stock ledger) and 0345 (the tabs) first.';
  end if;
end $$;

-- A tab change finds the moves of its own tab lines by their keys, which all
-- start 'tab:<tab id>:<tab line>:'. It never walks a stock line's record: a
-- line that was never counted holds every sale since the pub began. The keys
-- are compared byte by byte ("C"), so every key with one prefix is one range
-- of this index, whatever the collation of the database.
create index pub_stock_moves_tab_key_idx on public.pub_stock_moves (key collate "C") where key is not null;

-- The one way the app changes a tab once this file is applied. It is
-- `change_pub_tab` (0345) and the stock of that change in one transaction.
-- The answer is the answer of `change_pub_tab`. Stock moves only when that
-- answer is `saved`, so a repeat, a late phone and a closed tab book nothing.
-- `p_written_by` is the member of staff who made the change. The moves name
-- them. A caller who does not run the pub changes nothing.
--
-- `p_pours` is what the drinks that this change ADDS take from stock, worked
-- out by the app from the pub's recipes as they are now: a list of
-- { field, unitPence, product, micro }. `field` and `unitPence` name the tab
-- line, `product` is the key of a stock line, and `micro` is millionths of a
-- tenth of a pack, a whole number above zero, for all the drinks the change
-- adds to that tab line. A pour goes only to a stock line that is that
-- product and pack when this change is written, under that line's lock. So a
-- line that became another product since the app read the recipe gets
-- nothing, and a product with no stock line books nothing.
--
-- WHAT COMES BACK is never worked out from a recipe. When a tab line comes
-- down to fewer drinks, each round gives back its own share for each of its
-- drinks that came off and that no earlier put-back gave back: the round's
-- move divided by its drinks, times those drinks. One drink's share is a
-- whole number of millionths, so the sum is exact. So:
--   a drink added by mistake and taken straight off gives back its own pour,
--     whatever the line held before;
--   a round that booked nothing (before the pub kept the stock line, before
--     this file, or when its stock could not be booked) gives nothing back;
--   a round from before the stock line's last count gives nothing back: it
--     is inside that count;
--   a line that leaves, and a void, give back exactly what is still out.
-- A stock line that was deleted took its moves with it. So did a line that
-- became another product or pack (0344). Nothing is booked for either.
-- lib/tabSales.ts `tabPutBack` is the same rule for the app's memory store.
--
-- ONE LOCK ORDER. The tab's row comes first. Then every stock line this
-- change may touch is locked in ONE statement, by id, which is the ledger's
-- own order. Each move then names its stock line by id, so
-- `append_pub_stock_moves` locks only lines this change already holds and
-- waits for nothing. A line that becomes the product of a pour after that
-- statement is not in the set and gets no move, so no second lock can come
-- out of order and two changes never wait on each other.
--
-- A close books nothing: its drinks left the stock when they went on.
create function public.change_pub_tab_stock(
  p_venue_ids text[], p_writers uuid[], p_written_by uuid, p_id uuid, p_revision integer, p_status text, p_lines jsonb,
  p_key uuid, p_pours jsonb
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_was public.pub_tabs;
  v_answer jsonb;
  v_prefix text := 'tab:' || p_id::text || ':';
  v_changed jsonb;
  v_locked uuid[];
  v_moves jsonb;
  v_wait text;
begin
  if (p_written_by = any (p_writers)) is not true then
    return null;
  end if;
  -- The tab's lock comes first and is held to the end, so the stock below belongs to this change alone.
  select * into v_was from public.pub_tabs t
    where t.id = p_id and t.venue_id = any (p_venue_ids) and t.written_by = any (p_writers)
    for update;
  if not found then
    return null;
  end if;
  v_answer := public.change_pub_tab(p_venue_ids, p_writers, p_id, p_revision, p_status, p_lines, p_key);
  -- Without the ledger (0344 rolled back) the tab still changes.
  if v_answer->>'outcome' is distinct from 'saved' or p_status = 'closed'
    or to_regprocedure('public.append_pub_stock_moves(text,text[],uuid[],uuid,jsonb)') is null then
    return v_answer;
  end if;

  -- The stock of the change. Whatever goes wrong in here undoes only what is in here: the tab change above stands.
  begin
    v_wait := current_setting('lock_timeout');
    perform set_config('lock_timeout', '1000ms', true);

    -- The tab lines that hold more or fewer drinks than before. A void takes every drink off.
    with was as (
      select left(md5((l.line->>'field') || chr(31) || (l.line->>'unitPence')), 16) as line, sum((l.line->>'quantity')::integer) as drinks
      from jsonb_array_elements(v_was.lines) as l(line) group by 1
    ), now as (
      select left(md5((l.line->>'field') || chr(31) || (l.line->>'unitPence')), 16) as line, sum((l.line->>'quantity')::integer) as drinks
      from jsonb_array_elements(case when p_status = 'open' then v_answer->'tab'->'lines' else '[]'::jsonb end) as l(line) group by 1
    )
    select coalesce(jsonb_agg(jsonb_build_object('line', line, 'was', coalesce(w.drinks, 0), 'now', coalesce(n.drinks, 0))), '[]'::jsonb)
      into v_changed
      from was w full join now n using (line)
      where coalesce(w.drinks, 0) <> coalesce(n.drinks, 0);

    -- Every stock line this change may touch, locked once and in the ledger's own order (by id). `seen` is read by
    -- itself (materialized), so the only way to it is the range of keys of each tab line that came down.
    with seen as materialized (
      select m.line_id, max(m.seq) as seq
      from jsonb_to_recordset(v_changed) as c(line text, was integer, now integer)
      join public.pub_stock_moves m
        on m.key >= (v_prefix || c.line || ':') collate "C" and m.key < (v_prefix || c.line || ';') collate "C"
      where c.now < c.was
      group by m.line_id
    )
    select coalesce(array_agg(held.id), '{}') into v_locked from (
      select s.id from public.pub_stock_lines s
      where s.venue_id = any (p_venue_ids) and s.written_by = any (p_writers)
        and (exists (select 1 from jsonb_array_elements(coalesce(p_pours, '[]'::jsonb)) as p(pour) where p.pour->>'product' = s.line_key)
          or exists (select 1 from seen b where b.line_id = s.id and b.seq > coalesce(s.counted_seq, 0)))
      order by s.id for update
    ) held;

    with changed as (
      select * from jsonb_to_recordset(v_changed) as c(line text, was integer, now integer)
    ), booked as materialized (
      -- Every move of a tab line that came down, read again now that its stock lines are locked. ':' to ';' is
      -- every key that starts with the tab line, byte by byte.
      select m.line_id, m.seq, m.tenths, m.key, c.line, c.now
      from changed c
      join public.pub_stock_moves m
        on m.key >= (v_prefix || c.line || ':') collate "C" and m.key < (v_prefix || c.line || ';') collate "C"
      where c.now < c.was
    ), rounds as (
      -- Each round that a tab line which came down booked on a stock line since that line's last count. A large round is booked in parts.
      select s.id as line_id, s.line_key, m.line, m.now, max(m.seq) as seq, sum(m.tenths) as tenths,
        split_part(split_part(m.key, ':', 4), '-', 1)::integer as first,
        split_part(split_part(m.key, ':', 4), '-', 2)::integer as last
      from booked m
      join public.pub_stock_lines s on s.id = m.line_id and s.id = any (v_locked) and m.seq > coalesce(s.counted_seq, 0)
      where m.tenths < 0
      group by s.id, s.line_key, m.line, m.now, split_part(m.key, ':', 4), split_part(split_part(m.key, ':', 5), '.', 1)
    ), wanted as (
      -- What comes back: for each round, its drinks above the line's new number that no later put-back gave back.
      select r.line_id, r.line_key, r.line, r.now::text as place,
        sum(-r.tenths * greatest(0, least(r.last, coalesce(b.kept, r.last)) - greatest(r.first, r.now + 1) + 1) / (r.last - r.first + 1)) as tenths
      from rounds r
      left join lateral (
        select min(split_part(p.key, ':', 4)::integer) as kept from booked p
        where p.line_id = r.line_id and p.line = r.line and p.seq > r.seq and p.tenths > 0
      ) b on true
      group by r.line_id, r.line_key, r.line, r.now
      union all
      -- What goes out: each pour, on the stock line the pub uses for its product among the lines locked above.
      select t.id, p.product, c.line, (c.was + 1)::text || '-' || c.now::text, -sum(p.micro) / 1000000
      from jsonb_to_recordset(coalesce(p_pours, '[]'::jsonb)) as p(field text, "unitPence" text, product text, micro numeric)
      join changed c on c.line = left(md5(p.field || chr(31) || p."unitPence"), 16) and c.now > c.was
      cross join lateral (
        select s.id from public.pub_stock_lines s where s.id = any (v_locked) and s.line_key = p.product
        order by s.counted_at desc nulls last, s.created_at, s.id limit 1
      ) t
      where p_status = 'open' and p.micro > 0
      group by t.id, p.product, c.line, c.was, c.now
    )
    -- The ledger takes at most 9990 tenths in a move, so a larger figure is booked in parts.
    select jsonb_agg(jsonb_build_object(
        'line_id', w.line_id, 'line_key', w.line_key, 'kind', 'sale',
        'tenths', sign(w.tenths) * least(9990, abs(w.tenths) - 9990 * n.part),
        'key', v_prefix || w.line || ':' || w.place || ':' || p_key::text || case when n.part = 0 then '' else '.' || n.part::text end))
      into v_moves
      from (select line_id, line_key, line, place, round(tenths, 6) as tenths from wanted) w
      cross join lateral generate_series(0, (ceil(abs(w.tenths) / 9990) - 1)::integer) as n(part)
      where w.tenths <> 0;

    if v_moves is not null then
      perform public.append_pub_stock_moves(v_was.venue_id, p_venue_ids, p_writers, p_written_by, v_moves);
    end if;
    perform set_config('lock_timeout', v_wait, true);
  exception when others then
    raise warning 'Tab % changed and its stock was not booked: % (%)', p_id, sqlerrm, sqlstate;
  end;
  return v_answer;
end $$;

revoke all on function public.change_pub_tab_stock(text[], uuid[], uuid, uuid, integer, text, jsonb, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.change_pub_tab_stock(text[], uuid[], uuid, uuid, integer, text, jsonb, uuid, jsonb) to service_role;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'posthog_reader') then
    revoke all on function public.change_pub_tab_stock(text[], uuid[], uuid, uuid, integer, text, jsonb, uuid, jsonb) from posthog_reader;
  end if;
end $$;

commit;
