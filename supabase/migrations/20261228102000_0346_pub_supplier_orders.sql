-- A pub's orders to its suppliers: saved, sent, then received or cancelled.
-- Apply only on the captain's instruction, after 0344.
--
-- These rows are one pub's private figures. No browser role, export view or
-- public page reads them. A row holds no supplier's phone number, email or
-- address, and we never contact a supplier: the pub sends the order itself.
--
-- Each row records the account that wrote it in `written_by`. The app reads a
-- row only while that account is a verified operator of the pub, so a later
-- operator of the same pub never reads an earlier operator's orders.
--
-- THE ROWS LEAVE WITH THE ACCOUNT. `written_by` keys to the auth user with ON
-- DELETE CASCADE, so deleting an account deletes every order it wrote. The
-- deliveries an order added to the stock record belong to their stock lines
-- (0344). A delivery stays while another account keeps its stock line, and
-- what the pub holds does not change. A stock line the deleted account kept
-- itself leaves with that account, and its deliveries with it.
begin;

-- Whole packs from `p_min` to 999 as a number, or null when `p_value` is not
-- that. 2.0 is two packs. CASE reads the amount as a number only after it has
-- seen that it is one, so no value raises.
create function public.pub_order_packs(p_value jsonb, p_min integer) returns integer
language sql immutable set search_path = '' as $$
  select case when jsonb_typeof(p_value) = 'number' then
    case when (p_value #>> '{}')::numeric between p_min and 999 and (p_value #>> '{}')::numeric = trunc((p_value #>> '{}')::numeric)
      then (p_value #>> '{}')::numeric::integer end
  end
$$;

-- True when `p_lines` is what an order may hold: 1 to 60 lines, one for each
-- product, and each line exactly { line_key, name, pack, ordered, received }
-- with text inside its limits, `ordered` from 1 pack and `received` null or
-- from 0 packs. The table CHECK calls it, so no order holds any other line.
create function public.pub_supplier_order_lines_ok(p_lines jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select case when jsonb_typeof(p_lines) = 'array' then
    jsonb_array_length(p_lines) between 1 and 60
    and not exists (
      select 1 from jsonb_array_elements(p_lines) as l(line)
      where case when jsonb_typeof(l.line) = 'object' then
        (select count(*) from jsonb_object_keys(l.line)) <> 5
        or (jsonb_typeof(l.line->'line_key') = 'string' and char_length(l.line->>'line_key') between 3 and 170) is not true
        or (jsonb_typeof(l.line->'name') = 'string' and char_length(l.line->>'name') between 1 and 120) is not true
        or (jsonb_typeof(l.line->'pack') = 'string' and char_length(l.line->>'pack') between 1 and 40) is not true
        or public.pub_order_packs(l.line->'ordered', 1) is null
        or (jsonb_typeof(l.line->'received') = 'null' or public.pub_order_packs(l.line->'received', 0) is not null) is not true
      else true end
    )
    and (select count(distinct l.line->>'line_key') from jsonb_array_elements(p_lines) as l(line)) = jsonb_array_length(p_lines)
  else false end
$$;

-- `supplier` is null for the lines the pub must buy from its landlord.
-- `lines` is a list of { line_key, name, pack, ordered, received }: whole
-- packs, and `received` is null until the order is received. `revision` goes
-- up by one with each change of status. `key` names the attempt that saved
-- the order: the same key sent again is the same order, not a second one.
create table public.pub_supplier_orders (
  id uuid primary key default gen_random_uuid(),
  venue_id text not null check (char_length(venue_id) between 1 and 120),
  written_by uuid not null references auth.users (id) on delete cascade,
  supplier text check (char_length(supplier) between 1 and 80),
  status text not null default 'draft' check (status in ('draft', 'sent', 'received', 'cancelled')),
  lines jsonb not null check (public.pub_supplier_order_lines_ok(lines)),
  key text not null check (key ~ '^[A-Za-z0-9:._-]{8,120}$'),
  revision integer not null default 1 check (revision >= 1),
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  closed_at timestamptz,
  check (status <> 'draft' or sent_at is null),
  check (status <> 'sent' or sent_at is not null),
  check ((status in ('received', 'cancelled')) = (closed_at is not null))
);
create index pub_supplier_orders_venue_idx on public.pub_supplier_orders (venue_id, status, created_at desc);
create index pub_supplier_orders_written_by_idx on public.pub_supplier_orders (written_by);
create unique index pub_supplier_orders_key_idx on public.pub_supplier_orders (venue_id, written_by, key);

alter table public.pub_supplier_orders enable row level security;
create policy pub_supplier_orders_client_deny on public.pub_supplier_orders
  as restrictive for all to anon, authenticated using (false) with check (false);
revoke all on public.pub_supplier_orders from public, anon, authenticated, service_role;
grant select on public.pub_supplier_orders to service_role;

-- Both lists share a snapshot. Reinstating a former operator can reveal more
-- open orders than the limit on new drafts, so only closed orders are capped.
create function public.pub_orders_for_stock(p_venue_ids text[], p_writers uuid[], p_closed integer)
returns setof public.pub_supplier_orders
language sql stable security invoker set search_path = '' as $$
  select * from public.pub_supplier_orders
    where venue_id = any(p_venue_ids) and written_by = any(p_writers) and closed_at is null
  union all
  (select * from public.pub_supplier_orders
    where venue_id = any(p_venue_ids) and written_by = any(p_writers) and closed_at is not null
    order by closed_at desc, id limit greatest(p_closed, 0))
  order by closed_at desc nulls first, created_at desc, id
$$;
revoke all on function public.pub_orders_for_stock(text[], uuid[], integer) from public, anon, authenticated;
grant execute on function public.pub_orders_for_stock(text[], uuid[], integer) to service_role;

-- The one way to save an order. A pub keeps at most `p_max_open` orders that
-- are not received or cancelled, and 20 when no limit is given. `p_key` names
-- the attempt: when the pub already holds an order saved with that key, its id
-- comes back and nothing is saved again. Null when the pub is full, when the
-- account does not run it, or when the lines are not what an order may hold.
create function public.add_pub_supplier_order(
  p_venue_id text, p_venue_ids text[], p_writers uuid[], p_written_by uuid, p_supplier text, p_lines jsonb, p_key text,
  p_max_open integer default 20
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_venue text;
begin
  if (p_venue_id = any (p_venue_ids)) is not true or (p_written_by = any (p_writers)) is not true
    or p_key is null or public.pub_supplier_order_lines_ok(p_lines) is not true then
    return null;
  end if;
  -- A new order has received nothing.
  if exists (select 1 from jsonb_array_elements(p_lines) as l(line) where jsonb_typeof(l.line->'received') <> 'null') then
    return null;
  end if;
  -- One pub's open orders grow one request at a time. Every id the pub has had is locked, in one order,
  -- so two callers that list the ids in a different order still wait for each other.
  for v_venue in select distinct v.id from unnest(p_venue_ids) as v(id) order by v.id loop
    perform pg_advisory_xact_lock(hashtextextended(v_venue, 342));
  end loop;
  select o.id into v_id from public.pub_supplier_orders o
    where o.venue_id = any (p_venue_ids) and o.written_by = any (p_writers) and o.key = p_key;
  if v_id is not null then
    return v_id;
  end if;
  if (select count(*) from public.pub_supplier_orders o
    where o.venue_id = any (p_venue_ids) and o.written_by = any (p_writers) and o.status in ('draft', 'sent')) >= coalesce(p_max_open, 20) then
    return null;
  end if;
  insert into public.pub_supplier_orders (venue_id, written_by, supplier, lines, key)
    values (p_venue_id, p_written_by, p_supplier, p_lines, p_key)
    returning id into v_id;
  return v_id;
end $$;

-- THE ONE WAY AN ORDER CHANGES STATUS. It checks the status the order is in
-- and the revision the caller read, under a lock on the row, so two requests
-- at once cannot both move it and an order is received once.
--   draft -> sent, received, cancelled        sent -> received, cancelled
-- lib/pubOrders.ts `canMoveOrder` is the same table, and the migration proof
-- holds the two equal.
--
-- To receive, `p_received` maps each line_key of the order, and nothing else,
-- to the whole packs that arrived. The same transaction saves them on the
-- order and adds one `delivery` move with the order's id for each line that
-- got any, when the pub's stock list still holds that line. When two lines the
-- pub reads hold the product, the delivery goes to the one in use: the line
-- counted last, and the oldest when none is counted (the rule of 0344).
--
-- THE SAME CHANGE SENT AGAIN ANSWERS 'saved'. When the order is already in
-- `p_to`, one revision after the one the caller read, and for a receive holds
-- the same amounts, the first try saved it and this one changes nothing.
-- Answers 'saved', 'missing' (no such order for this pub), 'conflict' (the
-- order moved on, or cannot move that way) or 'invalid' (a line has no count).
create function public.move_pub_supplier_order(
  p_venue_id text, p_venue_ids text[], p_writers uuid[], p_written_by uuid,
  p_order_id uuid, p_to text, p_revision integer, p_received jsonb
) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_order public.pub_supplier_orders;
  v_lines jsonb;
begin
  if (p_venue_id = any (p_venue_ids)) is not true or (p_written_by = any (p_writers)) is not true then
    return 'missing';
  end if;
  select * into v_order from public.pub_supplier_orders o
    where o.id = p_order_id and o.venue_id = any (p_venue_ids) and o.written_by = any (p_writers)
    for update;
  if not found then
    return 'missing';
  end if;

  -- The order's lines with what arrived. Null when a line has no whole count or `p_received` names anything else.
  if p_to = 'received' then
    if jsonb_typeof(p_received) = 'object' then
      if (select count(*) from jsonb_object_keys(p_received)) = jsonb_array_length(v_order.lines) then
        select case when bool_and(public.pub_order_packs(p_received->(l.line->>'line_key'), 0) is not null) then
            jsonb_agg(l.line || jsonb_build_object('received', public.pub_order_packs(p_received->(l.line->>'line_key'), 0)) order by l.place) end
          into v_lines from jsonb_array_elements(v_order.lines) with ordinality as l(line, place);
      end if;
    end if;
  else
    v_lines := v_order.lines;
  end if;

  if v_order.status = p_to and v_order.revision - 1 = p_revision and v_order.lines = v_lines then
    return 'saved';
  end if;
  if v_order.revision is distinct from p_revision or (
    (v_order.status = 'draft' and p_to in ('sent', 'received', 'cancelled'))
    or (v_order.status = 'sent' and p_to in ('received', 'cancelled'))
  ) is not true then
    return 'conflict';
  end if;
  if v_lines is null then
    return 'invalid';
  end if;

  if p_to = 'received' then
    -- The stock ledger selects and books the locked lines in one statement.
    perform public.append_pub_stock_moves(p_venue_id, p_venue_ids, p_writers, p_written_by, (
      select coalesce(jsonb_agg(jsonb_build_object(
        'line_key', l.line->>'line_key', 'kind', 'delivery', 'tenths', (l.line->>'received')::integer * 10,
        'order_id', v_order.id, 'key', 'order:' || v_order.id
      )), '[]'::jsonb) from jsonb_array_elements(v_lines) as l(line)
      where (l.line->>'received')::integer > 0
    ));
  end if;

  update public.pub_supplier_orders o set
    status = p_to, lines = v_lines, revision = o.revision + 1,
    sent_at = case when p_to = 'sent' then now() else o.sent_at end,
    closed_at = case when p_to in ('received', 'cancelled') then now() else null end
    where o.id = v_order.id;
  return 'saved';
end $$;

revoke all on function public.pub_order_packs(jsonb, integer) from public, anon, authenticated;
revoke all on function public.pub_supplier_order_lines_ok(jsonb) from public, anon, authenticated;
revoke all on function public.add_pub_supplier_order(text, text[], uuid[], uuid, text, jsonb, text, integer) from public, anon, authenticated;
revoke all on function public.move_pub_supplier_order(text, text[], uuid[], uuid, uuid, text, integer, jsonb) from public, anon, authenticated;
grant execute on function public.add_pub_supplier_order(text, text[], uuid[], uuid, text, jsonb, text, integer) to service_role;
grant execute on function public.move_pub_supplier_order(text, text[], uuid[], uuid, uuid, text, integer, jsonb) to service_role;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'posthog_reader') then
    revoke all on public.pub_supplier_orders from posthog_reader;
    revoke all on function public.pub_orders_for_stock(text[], uuid[], integer) from posthog_reader;
    revoke all on function public.pub_order_packs(jsonb, integer) from posthog_reader;
    revoke all on function public.pub_supplier_order_lines_ok(jsonb) from posthog_reader;
    revoke all on function public.add_pub_supplier_order(text, text[], uuid[], uuid, text, jsonb, text, integer) from posthog_reader;
    revoke all on function public.move_pub_supplier_order(text, text[], uuid[], uuid, uuid, text, integer, jsonb) from posthog_reader;
  end if;
end $$;

commit;
