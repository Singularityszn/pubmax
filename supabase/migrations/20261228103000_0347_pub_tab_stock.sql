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
-- WHAT THE LEDGER HOLDS FOR A TAB. Every move this file books carries the key
-- `tab:<tab id>:<tab line>:<attempt key>`. `<tab line>` is the md5 of the
-- line's drink and price, which is how a tab tells its lines apart. A drink
-- that goes on is a `sale` (negative). A drink that comes off is a
-- `correction` (positive) with the same kind of key. The ledger keeps one move
-- for a stock line and a key, so an attempt that arrives twice books once.
--
-- A sale is the pour alone. Draught loss is not in it: waste is what the pub
-- records by hand or what its next count shows.
--
-- A tab still holds no payment, no card data and nothing about a drinker. A
-- move names a product, the member of staff who made the tab change, and the
-- tab by its id.
--
-- ROLL THIS FILE BACK BEFORE 0344. This file widens a column of the ledger's
-- table. If 0344 is rolled back alone and applied again, that column is three
-- decimals again and a night of single pints drifts: roll this file back and
-- apply it again.
begin;

do $$
begin
  if to_regclass('public.pub_stock_moves') is null
    or to_regprocedure('public.change_pub_tab(text[],uuid[],uuid,integer,text,jsonb,uuid)') is null then
    raise exception 'Apply 0344 (the stock ledger) and 0345 (the tabs) first.';
  end if;
end $$;

-- A pint is 0.113636 tenths of an 11 gallon keg. At three decimals each pint
-- books 0.114, and 200 of them drift by more than half a pint. Six decimals
-- keep a night of single pours equal to one large round. A move by hand is
-- still whole tenths, and a count is still a whole number.
alter table public.pub_stock_moves alter column tenths type numeric(10, 6);

-- The one way the app changes a tab once this file is applied. It is
-- `change_pub_tab` (0345) and the stock of that change, together or not at all.
-- The answer is the answer of `change_pub_tab`. Stock moves only when that
-- answer is `saved`, so a repeat, a late phone and a closed tab book nothing.
-- `p_written_by` is the member of staff who made the change. The moves name
-- them. A caller who does not run the pub changes nothing.
--
-- `p_pours` is what the drinks that this change ADDS take from stock, worked
-- out by the app from the pub's recipes as they are now: a list of
-- { field, unitPence, product, micro }. `field` and `unitPence` name the tab
-- line, `product` is the key of a stock line, and `micro` is millionths of a
-- tenth of a pack, a whole number above zero. A pour goes only to a stock line
-- that is that product and pack when this change is written, under that
-- line's lock (0344). So a line that became another product since the app
-- read the recipe gets nothing, and a product with no stock line books
-- nothing.
--
-- WHAT COMES BACK is never worked out from a recipe. When a line's quantity
-- goes down, a line leaves or the tab is voided, each stock line gets back the
-- same share of what THAT TAB LINE took from it: all of it for a line that
-- leaves, and (drinks taken off / drinks on the line) for a lower quantity. So
-- a recipe, a link or a stock line that changed since the pour cannot send the
-- stock to the wrong place. Only pours since the stock line's last count come
-- back: an older pour is already inside that count. A stock line that was
-- deleted took its moves with it. So did a line that became another product
-- or pack (0344). Nothing is booked for either, and the tab still changes.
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
  v_gone jsonb;
  v_moves jsonb;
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

  -- The tab lines that hold fewer drinks than before, and how many fewer. A void takes every drink off.
  with was as (
    select md5((l.line->>'field') || chr(31) || (l.line->>'unitPence')) as line, sum((l.line->>'quantity')::integer) as drinks
    from jsonb_array_elements(v_was.lines) as l(line) group by 1
  ), now as (
    select md5((l.line->>'field') || chr(31) || (l.line->>'unitPence')) as line, sum((l.line->>'quantity')::integer) as drinks
    from jsonb_array_elements(case when p_status = 'open' then v_answer->'tab'->'lines' else '[]'::jsonb end) as l(line) group by 1
  )
  select jsonb_agg(jsonb_build_object('line', w.line, 'was', w.drinks, 'back', w.drinks - coalesce(n.drinks, 0))) into v_gone
    from was w left join now n using (line)
    where w.drinks > coalesce(n.drinks, 0);

  -- Every stock line this change may touch, locked in the ledger's own order (by id), so two requests never wait on
  -- each other. `append_pub_stock_moves` locks its lines again: each one is in this set, so it waits for nothing.
  perform 1 from public.pub_stock_lines s
    where s.venue_id = any (p_venue_ids) and s.written_by = any (p_writers)
      and (exists (select 1 from jsonb_array_elements(coalesce(p_pours, '[]'::jsonb)) as p(pour) where p.pour->>'product' = s.line_key)
        or (v_gone is not null and exists (select 1 from public.pub_stock_moves m
          where m.line_id = s.id and m.seq > coalesce(s.counted_seq, 0) and starts_with(m.key, v_prefix))))
    order by s.id for update;

  with wanted as (
    select s.id as line_id, s.line_key, g.line, round(-sum(m.tenths) * g.back / g.was, 6) as tenths
    from jsonb_to_recordset(coalesce(v_gone, '[]'::jsonb)) as g(line text, was numeric, back numeric)
    join public.pub_stock_lines s on s.venue_id = any (p_venue_ids) and s.written_by = any (p_writers)
    join public.pub_stock_moves m
      on m.line_id = s.id and m.seq > coalesce(s.counted_seq, 0) and starts_with(m.key, v_prefix || g.line || ':')
    group by s.id, s.line_key, g.line, g.back, g.was
    having sum(m.tenths) < 0
    union all
    select null, p.pour->>'product', md5((p.pour->>'field') || chr(31) || (p.pour->>'unitPence')),
      -sum((p.pour->>'micro')::numeric) / 1000000
    from jsonb_array_elements(coalesce(p_pours, '[]'::jsonb)) as p(pour)
    where p_status = 'open' and (p.pour->>'micro')::numeric > 0
    group by 2, 3
  )
  -- The ledger takes at most 9990 tenths in a move, so a larger figure is booked in parts.
  select jsonb_agg(jsonb_build_object(
      'line_id', w.line_id, 'line_key', w.line_key,
      'kind', case when w.tenths < 0 then 'sale' else 'correction' end,
      'tenths', sign(w.tenths) * least(9990, abs(w.tenths) - 9990 * n.part),
      'key', v_prefix || w.line || ':' || p_key::text || case when n.part = 0 then '' else '.' || n.part::text end))
    into v_moves
    from wanted w cross join lateral generate_series(0, (ceil(abs(w.tenths) / 9990) - 1)::integer) as n(part)
    where w.tenths <> 0;

  if v_moves is not null then
    perform public.append_pub_stock_moves(v_was.venue_id, p_venue_ids, p_writers, p_written_by, v_moves);
  end if;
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
