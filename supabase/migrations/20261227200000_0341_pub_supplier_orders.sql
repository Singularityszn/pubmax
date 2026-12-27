-- A pub's orders to its suppliers: saved, sent, then received or cancelled.
-- Apply only on the captain's instruction, after 0340.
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
-- deliveries an order added to the stock record stay with the account that
-- received them.
begin;

-- `supplier` is null for the lines the pub must buy from its landlord.
-- `lines` is a list of { line_key, name, pack, ordered, received }: whole
-- packs, and `received` is null until the order is received. `revision` goes
-- up by one with each change of status.
create table public.pub_supplier_orders (
  id uuid primary key default gen_random_uuid(),
  venue_id text not null check (char_length(venue_id) between 1 and 120),
  written_by uuid not null references auth.users (id) on delete cascade,
  supplier text check (char_length(supplier) between 1 and 80),
  status text not null default 'draft' check (status in ('draft', 'sent', 'received', 'cancelled')),
  lines jsonb not null check (jsonb_typeof(lines) = 'array' and jsonb_array_length(lines) between 1 and 60),
  revision integer not null default 1 check (revision >= 1),
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  closed_at timestamptz,
  check (status <> 'draft' or sent_at is null),
  check ((status in ('received', 'cancelled')) = (closed_at is not null))
);
create index pub_supplier_orders_venue_idx on public.pub_supplier_orders (venue_id, status, created_at desc);
create index pub_supplier_orders_written_by_idx on public.pub_supplier_orders (written_by);

alter table public.pub_supplier_orders enable row level security;
create policy pub_supplier_orders_client_deny on public.pub_supplier_orders
  as restrictive for all to anon, authenticated using (false) with check (false);
revoke all on public.pub_supplier_orders from public, anon, authenticated, service_role;
grant select on public.pub_supplier_orders to service_role;

-- The one way to save an order. A pub keeps at most `p_max_open` orders that
-- are not received or cancelled. Null when the pub is full, when the account
-- does not run it, or when two lines name one product.
create function public.add_pub_supplier_order(
  p_venue_id text, p_venue_ids text[], p_writers uuid[], p_written_by uuid, p_supplier text, p_lines jsonb, p_max_open integer
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  if p_venue_id is null or not (p_venue_id = any (p_venue_ids))
    or p_written_by is null or not (p_written_by = any (p_writers)) then
    return null;
  end if;
  if (select count(distinct l.line->>'line_key') from jsonb_array_elements(p_lines) as l(line)) <> jsonb_array_length(p_lines) then
    return null;
  end if;
  -- One pub's open orders grow one request at a time, under any id the pub has had.
  perform pg_advisory_xact_lock(hashtextextended(p_venue_ids[1], 341));
  if (select count(*) from public.pub_supplier_orders o
    where o.venue_id = any (p_venue_ids) and o.written_by = any (p_writers) and o.status in ('draft', 'sent')) >= p_max_open then
    return null;
  end if;
  insert into public.pub_supplier_orders (venue_id, written_by, supplier, lines)
    values (p_venue_id, p_written_by, p_supplier, p_lines)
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
-- got any, when the pub's stock list still holds that line.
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
  if p_venue_id is null or not (p_venue_id = any (p_venue_ids))
    or p_written_by is null or not (p_written_by = any (p_writers)) then
    return 'missing';
  end if;
  select * into v_order from public.pub_supplier_orders o
    where o.id = p_order_id and o.venue_id = any (p_venue_ids) and o.written_by = any (p_writers)
    for update;
  if not found then
    return 'missing';
  end if;
  if v_order.revision is distinct from p_revision or not (
    (v_order.status = 'draft' and p_to in ('sent', 'received', 'cancelled'))
    or (v_order.status = 'sent' and p_to in ('received', 'cancelled'))
  ) then
    return 'conflict';
  end if;

  v_lines := v_order.lines;
  if p_to = 'received' then
    if jsonb_typeof(p_received) is distinct from 'object' then
      return 'invalid';
    end if;
    -- CASE reads the amount as a number only after it has seen that it is one.
    if (select count(*) from jsonb_object_keys(p_received)) <> jsonb_array_length(v_order.lines) or exists (
      select 1 from jsonb_array_elements(v_order.lines) as l(line)
      where case when jsonb_typeof(p_received->(l.line->>'line_key')) = 'number'
        then (p_received->>(l.line->>'line_key'))::numeric not between 0 and 999
          or (p_received->>(l.line->>'line_key'))::numeric <> trunc((p_received->>(l.line->>'line_key'))::numeric)
        else true end
    ) then
      return 'invalid';
    end if;
    select jsonb_agg(l.line || jsonb_build_object('received', (p_received->>(l.line->>'line_key'))::integer) order by l.place)
      into v_lines from jsonb_array_elements(v_order.lines) with ordinality as l(line, place);
    insert into public.pub_stock_moves (venue_id, written_by, line_key, kind, tenths, order_id)
      select p_venue_id, p_written_by, l.line->>'line_key', 'delivery', (l.line->>'received')::integer * 10, v_order.id
      from jsonb_array_elements(v_lines) with ordinality as l(line, place)
      where (l.line->>'received')::integer > 0
        and exists (select 1 from public.pub_stock_lines s
          where s.venue_id = any (p_venue_ids) and s.written_by = any (p_writers) and s.line_key = l.line->>'line_key')
      order by l.place;
  end if;

  update public.pub_supplier_orders o set
    status = p_to, lines = v_lines, revision = o.revision + 1,
    sent_at = case when p_to = 'sent' then now() else o.sent_at end,
    closed_at = case when p_to in ('received', 'cancelled') then now() else null end
    where o.id = v_order.id;
  return 'saved';
end $$;

revoke all on function public.add_pub_supplier_order(text, text[], uuid[], uuid, text, jsonb, integer) from public, anon, authenticated;
revoke all on function public.move_pub_supplier_order(text, text[], uuid[], uuid, uuid, text, integer, jsonb) from public, anon, authenticated;
grant execute on function public.add_pub_supplier_order(text, text[], uuid[], uuid, text, jsonb, integer) to service_role;
grant execute on function public.move_pub_supplier_order(text, text[], uuid[], uuid, uuid, text, integer, jsonb) to service_role;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'posthog_reader') then
    revoke all on public.pub_supplier_orders from posthog_reader;
    revoke all on function public.add_pub_supplier_order(text, text[], uuid[], uuid, text, jsonb, integer) from posthog_reader;
    revoke all on function public.move_pub_supplier_order(text, text[], uuid[], uuid, uuid, text, integer, jsonb) from posthog_reader;
  end if;
end $$;

commit;
