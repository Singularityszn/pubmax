-- Save a calculated draft only while its products, supplier and shortage match.
-- Manual orders continue to use 0346. A retry can return a sent or received order.
create function public.save_pub_order_draft(
  p_venue_id text, p_venue_ids text[], p_written_by uuid, p_supplier text,
  p_original text, p_lines jsonb, p_ids uuid[], p_key text, p_max_open integer
) returns text language plpgsql security definer set search_path = '' as $$
declare
  v_venue text;
  v_writers uuid[];
  v_id uuid;
  v_matching integer;
begin
  if p_venue_id is distinct from p_venue_ids[1] or p_venue_id is null or
     public.pub_supplier_order_lines_ok(p_lines) is not true then return 'changed'; end if;
  for v_venue in select distinct v.id from unnest(p_venue_ids) as v(id) order by v.id loop
    perform pg_advisory_xact_lock(hashtextextended(v_venue, 342));
  end loop;
  -- The first claim for each account wins, including a revoked canonical claim.
  perform 1 from public.venue_operators c where c.venue_id = any(p_venue_ids) order by c.id for share;
  select array_agg(account_id) into v_writers from (
    select distinct on (c.account_id) c.account_id, c.verification_state
    from public.venue_operators c where c.venue_id = any(p_venue_ids)
    order by c.account_id, array_position(p_venue_ids, c.venue_id)
  ) current_claims where verification_state = 'verified';
  if (p_written_by = any(v_writers)) is not true then return 'changed'; end if;
  select o.id into v_id from public.pub_supplier_orders o
    where o.venue_id = any(p_venue_ids) and o.written_by = any(v_writers) and o.key = p_key;
  if found then return v_id::text; end if;

  -- Take the stock list lock used by add and edit (0333), then inspect every
  -- visible line. Reinstating a second operator can reveal a duplicate product.
  perform pg_advisory_xact_lock(hashtextextended(p_venue_ids[1], 333));
  -- Receipts lock the order before the lines. Counts and pours lock the lines by id.
  perform 1 from public.pub_supplier_orders o
    where o.venue_id = any(p_venue_ids) and o.written_by = any(v_writers) and o.status in ('draft','sent')
    order by o.id for update;
  perform 1 from public.pub_stock_lines s
    where s.venue_id = any(p_venue_ids) and s.written_by = any(v_writers)
    order by s.id for update;
  if (select count(*) > 150 or count(*) <> count(distinct s.line_key)
      from public.pub_stock_lines s where s.venue_id = any(p_venue_ids) and s.written_by = any(v_writers))
    then return 'changed'; end if;
  with incoming as (
    select item->>'line_key' as product, sum((item->>'ordered')::integer) as packs
    from public.pub_supplier_orders o cross join lateral jsonb_array_elements(o.lines) item
    where o.venue_id = any(p_venue_ids) and o.written_by = any(v_writers) and o.status in ('draft','sent')
    group by 1
  )
  select count(*) into v_matching
    from jsonb_array_elements(p_lines) with ordinality as d(item, n)
    join public.pub_stock_lines s on s.id = p_ids[d.n::integer] and s.line_key = d.item->>'line_key'
    join public.pub_stock_moved(p_venue_ids, v_writers) h on h.line_id = s.id
    left join incoming i on i.product = s.line_key
    where h.count_tenths is not null and h.name = d.item->>'name' and h.pack = d.item->>'pack'
      and ((h.tied and p_original is null and p_supplier is null) or
        (not h.tied and p_supplier is not null and lower(trim(h.supplier)) = lower(p_original)))
      and (d.item->>'ordered')::integer = ceil((h.par_tenths - greatest(0, round(h.count_tenths + h.moved))) / 10) - coalesce(i.packs, 0);
  if v_matching <> jsonb_array_length(p_lines) then return 'changed'; end if;
  return public.add_pub_supplier_order(p_venue_id, p_venue_ids, v_writers, p_written_by,
    p_supplier, p_lines, p_key, p_max_open)::text;
end $$;
revoke all on function public.save_pub_order_draft(text,text[],uuid,text,text,jsonb,uuid[],text,integer) from public, anon, authenticated;
grant execute on function public.save_pub_order_draft(text,text[],uuid,text,text,jsonb,uuid[],text,integer) to service_role;
do $$ begin
  if exists (select from pg_roles where rolname = 'posthog_reader') then
    revoke all on function public.save_pub_order_draft(text,text[],uuid,text,text,jsonb,uuid[],text,integer) from posthog_reader;
  end if;
end $$;
