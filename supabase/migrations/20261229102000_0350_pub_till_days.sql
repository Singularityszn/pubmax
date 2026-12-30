-- One final drinks report per trading day. The report includes closed tabs.
-- Only pours above those tabs move stock. No till file or receipt is retained.
begin;

create table public.pub_till_days (
  venue_id text not null check (char_length(venue_id) between 1 and 120),
  written_by uuid not null references auth.users(id) on delete cascade,
  trading_day date not null,
  report jsonb not null check (jsonb_typeof(report) = 'object' and jsonb_typeof(report->'lines') = 'array'
    and jsonb_array_length(report->'lines') between 1 and 500),
  created_at timestamptz not null default now(),
  primary key (venue_id, trading_day)
);
create index pub_till_days_writer_idx on public.pub_till_days (written_by);
alter table public.pub_till_days enable row level security;
create policy pub_till_days_client_deny on public.pub_till_days
  as restrictive for all to anon, authenticated using (false) with check (false);
revoke all on public.pub_till_days from public, anon, authenticated, service_role;
grant select on public.pub_till_days to service_role;

-- The report leaves with its author. Only the day lock and amounts already
-- included in a count survive, keyed by stock line without an author or prices.
create table public.pub_till_saved_days (
  venue_id text not null, trading_day date not null,
  counted_usage jsonb not null default '{}',
  primary key (venue_id, trading_day)
);
create index pub_till_counted_usage_idx on public.pub_till_saved_days using gin (counted_usage);
alter table public.pub_till_saved_days enable row level security;
create policy pub_till_saved_days_client_deny on public.pub_till_saved_days
  as restrictive for all to anon, authenticated using (false) with check (false);
revoke all on public.pub_till_saved_days from public, anon, authenticated, service_role;

-- A line reset removes its moves (0344). Remember which days lost evidence
-- of waste, without keeping the product, amount or notes.
create table public.pub_till_waste_gaps (
  venue_id text not null, trading_day date not null,
  primary key (venue_id, trading_day)
);
alter table public.pub_till_waste_gaps enable row level security;
create policy pub_till_waste_gaps_client_deny on public.pub_till_waste_gaps
  as restrictive for all to anon, authenticated using (false) with check (false);
revoke all on public.pub_till_waste_gaps from public, anon, authenticated, service_role;

create function public.pub_till_record_waste_gap() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.line_key = old.line_key then return new; end if;
  if to_regclass('public.pub_stock_moves') is not null then
    insert into public.pub_till_waste_gaps (venue_id, trading_day)
      select distinct old.venue_id, ((m.created_at at time zone 'Europe/London') - interval '5 hours')::date
      from public.pub_stock_moves m where m.line_id = old.id and m.kind = 'waste'
      on conflict do nothing;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;
revoke all on function public.pub_till_record_waste_gap() from public, anon, authenticated, service_role;
create trigger pub_till_waste_gap before delete or update of line_key on public.pub_stock_lines
  for each row execute function public.pub_till_record_waste_gap();

-- Never infer zero waste before the first fully observed London trading day.
create table pubmax_private.pub_till_start (installed_at timestamptz not null);
revoke all on pubmax_private.pub_till_start from public, anon, authenticated, service_role;

create function public.pub_till_waste_unknown(p_venues text[], p_writers uuid[], p_day date)
returns boolean language sql stable security definer set search_path = '' as $$
  select not exists (select from pubmax_private.pub_till_start
    where installed_at <= (p_day + time '05:00') at time zone 'Europe/London')
    or exists (select from public.pub_till_waste_gaps where venue_id = any(p_venues) and trading_day = p_day)
    or exists (select from public.pub_stock_lines l join public.pub_stock_moves m on l.id = m.line_id
      where l.venue_id = any(p_venues) and not (l.written_by = any(p_writers)) and m.kind = 'waste'
        and m.created_at >= (p_day + time '05:00') at time zone 'Europe/London'
        and m.created_at < ((p_day + 1) + time '05:00') at time zone 'Europe/London');
$$;
revoke all on function public.pub_till_waste_unknown(text[],uuid[],date) from public, anon, authenticated;
grant execute on function public.pub_till_waste_unknown(text[],uuid[],date) to service_role;

-- A departed operator can have booked a sale on a colleague's stock line.
-- Test completeness without ever returning hidden tab IDs or amounts.
create function public.pub_till_tabs_match(p_venues text[], p_day date, p_closed uuid[])
returns boolean language sql stable security definer set search_path = '' as $$
  select not exists (select from public.pub_till_saved_days where venue_id = any(p_venues) and trading_day = p_day)
    and not exists (select from public.pub_tabs where venue_id = any(p_venues)
      and status = 'open' and opened_at < ((p_day + 1) + time '05:00') at time zone 'Europe/London')
    -- If a tab was deleted before the day locks existed, its closing date
    -- is unknown. A surviving debit could belong to any day from that pour
    -- until installation. Later days have explicit deletion markers.
    and not exists (
      select from pubmax_private.pub_till_start s
      join public.pub_stock_lines l on l.venue_id = any(p_venues)
      join public.pub_stock_moves m on m.line_id = l.id
      where (p_day + time '05:00') at time zone 'Europe/London' < s.installed_at
        and m.created_at < ((p_day + 1) + time '05:00') at time zone 'Europe/London'
        and m.kind = 'sale' and m.tenths < 0 and m.key like 'tab:%'
        and not exists (select from public.pub_tabs t where t.id::text = split_part(m.key, ':', 2)
          and t.venue_id = any(p_venues)))
    and p_closed = array(select id from public.pub_tabs where venue_id = any(p_venues)
      and status = 'closed' and closed_at >= (p_day + time '05:00') at time zone 'Europe/London'
      and closed_at < ((p_day + 1) + time '05:00') at time zone 'Europe/London' order by id);
$$;
revoke all on function public.pub_till_tabs_match(text[],date,uuid[]) from public, anon, authenticated;
grant execute on function public.pub_till_tabs_match(text[],date,uuid[]) to service_role;

-- Keep an anonymous day lock if account deletion removes closed tabs.
create function public.pub_till_lost_tab() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- An open tab might have charged a surviving line at any point before
  -- deletion. Reserve those possible trading days without identifying it.
  if old.status = 'open' and not exists (
    select from public.pub_stock_moves where kind = 'sale' and tenths < 0 and key like 'tab:' || old.id || ':%'
  ) then return old; end if;
  insert into public.pub_till_saved_days(venue_id, trading_day)
    select old.venue_id, d::date from generate_series(
      ((coalesce(old.closed_at,old.opened_at) at time zone 'Europe/London') - interval '5 hours')::date::timestamp,
      ((coalesce(old.closed_at,now()) at time zone 'Europe/London') - interval '5 hours')::date::timestamp,
      interval '1 day') d
    on conflict do nothing;
  return old;
end $$;
revoke all on function public.pub_till_lost_tab() from public, anon, authenticated, service_role;
create trigger pub_till_lost_tab before delete on public.pub_tabs
  for each row when (old.status in ('open','closed')) execute function public.pub_till_lost_tab();

-- A new operator has no row to lock yet. Coordinate claim changes for
-- this venue with the final report, including changes under a former id.
create function pubmax_private.till_team_change() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op <> 'INSERT' then
    perform pg_advisory_xact_lock_shared(hashtextextended(old.venue_id, 35001));
  end if;
  if tg_op = 'DELETE' then return old; end if;
  if tg_op = 'INSERT' or new.venue_id is distinct from old.venue_id then
    perform pg_advisory_xact_lock_shared(hashtextextended(new.venue_id, 35001));
  end if;
  return new;
end $$;
revoke all on function pubmax_private.till_team_change() from public, anon, authenticated, service_role;
create trigger pub_till_team_change before insert or delete or update of account_id, venue_id, verification_state
  on public.venue_operators for each row execute function pubmax_private.till_team_change();

-- Hold the same venue lock for changes to invoices, links, measures and recipes.
create trigger pub_till_cost_change before insert or update or delete on public.pub_cost_lines
  for each row execute function pubmax_private.till_team_change();
create trigger pub_till_cost_change before insert or update or delete on public.pub_cost_settings
  for each row execute function pubmax_private.till_team_change();
create trigger pub_till_cost_change before insert or update or delete on public.pub_drink_costs
  for each row execute function pubmax_private.till_team_change();
create trigger pub_till_cost_change before insert or update or delete on public.pub_drink_specs
  for each row execute function pubmax_private.till_team_change();

-- The stock writer already holds the line. Do not wait in reverse lock order.
create function pubmax_private.till_waste_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  venue text;
begin
  select venue_id into strict venue from public.pub_stock_lines where id = new.line_id;
  if not pg_try_advisory_xact_lock_shared(hashtextextended(venue, 35001)) then
    raise exception 'Till report in progress' using errcode = '40001';
  end if;
  return new;
end $$;
revoke all on function pubmax_private.till_waste_change() from public, anon, authenticated, service_role;
create trigger pub_till_waste_change before insert on public.pub_stock_moves
  for each row when (new.kind = 'waste') execute function pubmax_private.till_waste_change();

-- Compare visible row versions without returning any invoice or recipe data.
create function public.pub_till_cost_version(p_venues text[], p_writers uuid[], p_day date)
returns text language sql stable set search_path = '' as $$
  select md5(coalesce(string_agg(version, ',' order by version), '')) from (
    select tableoid::text || ':' || ctid::text || ':' || xmin::text as version from public.pub_cost_lines
      where venue_id = any(p_venues) and written_by = any(p_writers)
    union all
    select tableoid::text || ':' || ctid::text || ':' || xmin::text as version from public.pub_cost_settings
      where venue_id = any(p_venues) and written_by = any(p_writers)
    union all
    select tableoid::text || ':' || ctid::text || ':' || xmin::text as version from public.pub_drink_costs
      where venue_id = any(p_venues) and written_by = any(p_writers)
    union all
    select tableoid::text || ':' || ctid::text || ':' || xmin::text as version from public.pub_drink_specs
      where venue_id = any(p_venues) and written_by = any(p_writers)
    union all
    select m.id::text from public.pub_stock_moves m join public.pub_stock_lines s on s.id = m.line_id
      where s.venue_id = any(p_venues) and s.written_by = any(p_writers) and m.kind = 'waste'
        and m.created_at >= (p_day + time '05:00') at time zone 'Europe/London'
        and m.created_at < ((p_day + 1) + time '05:00') at time zone 'Europe/London'
  ) versions
$$;

create function public.save_pub_till_day(
  p_venue_id text, p_venue_ids text[], p_writers uuid[], p_written_by uuid, p_day date,
  p_report jsonb, p_moves jsonb, p_closed uuid[], p_cost_version text
) returns text language plpgsql security definer set search_path = '' as $$
declare
  v_from timestamptz := (p_day + time '05:00') at time zone 'Europe/London';
  v_to timestamptz := ((p_day + 1) + time '05:00') at time zone 'Europe/London';
  v_rows integer;
  v_venue text;
  v_team text[];
begin
  if (p_venue_id = p_venue_ids[1]) is not true or (p_written_by = any (p_writers)) is not true
    or v_to > now() or p_report->>'day' is distinct from p_day::text
    or jsonb_typeof(p_moves) is distinct from 'array' then return 'changed'; end if;
  perform pg_advisory_xact_lock(hashtextextended('till:' || p_venue_id || ':' || p_day::text, 0));
  -- Refuse a concurrent membership change. A canonical claim takes
  -- priority over a verified claim on an alias, just as on the read path.
  for v_venue in select distinct unnest(p_venue_ids) order by 1 loop
    if not pg_try_advisory_xact_lock(hashtextextended(v_venue, 35001)) then return 'changed'; end if;
  end loop;
  select array_agg(e.account_id order by e.account_id) into v_team
    from (
      select distinct on (c.account_id) c.account_id, c.verification_state
      from public.venue_operators c where c.venue_id = any(p_venue_ids)
      order by c.account_id, array_position(p_venue_ids, c.venue_id)
    ) e where e.verification_state = 'verified';
  if v_team is distinct from array(select unnest(p_writers)::text order by 1) then return 'changed'; end if;
  if exists (select 1 from public.pub_till_saved_days where venue_id = any (p_venue_ids) and trading_day = p_day) then
    if exists (select 1 from public.pub_till_days where venue_id = any (p_venue_ids)
      and trading_day = p_day and written_by = any (p_writers)) then return 'exists'; end if;
    return 'changed';
  end if;
  if p_cost_version is distinct from public.pub_till_cost_version(p_venue_ids, p_writers, p_day) then return 'changed'; end if;
  if public.pub_till_tabs_match(p_venue_ids, p_day, p_closed) is not true then return 'changed'; end if;
  if exists (select from public.pub_tabs where id = any(p_closed) and not (written_by = any(p_writers))) then
    return 'changed';
  end if;

  -- Lock in the same order as the count and tab writers. A count taken during
  -- or after this shift must never have its sales taken off again.
  perform s.id from public.pub_stock_lines s
    join jsonb_to_recordset(p_moves) as m(id uuid, product text, micro bigint, counted boolean) on s.id = m.id
    where s.venue_id = any (p_venue_ids) and s.written_by = any (p_writers)
      and s.line_key = m.product and (s.counted_at >= v_from) = coalesce(m.counted, false)
      and m.micro between 1 and 9990000000
    order by s.id for update of s;
  get diagnostics v_rows = row_count;
  if v_rows <> jsonb_array_length(p_moves) then return 'changed'; end if;

  if p_report #>> '{profit,waste}' is not null and public.pub_till_waste_unknown(p_venue_ids, p_writers, p_day)
    then return 'changed'; end if;
  insert into public.pub_till_days(venue_id, written_by, trading_day, report)
    values (p_venue_id, p_written_by, p_day, p_report);
  insert into public.pub_till_saved_days(venue_id, trading_day, counted_usage)
    select p_venue_id, p_day, coalesce(jsonb_object_agg(m.id::text, m.micro), '{}')
    from jsonb_to_recordset(p_moves) as m(id uuid, micro bigint, counted boolean) where m.counted;
  -- Use the last moment of service for the day book. Sequence, not time,
  -- orders stock changes. A duplicate key aborts the whole report.
  insert into public.pub_stock_moves(line_id, written_by, kind, tenths, key, note, created_at)
    select m.id, p_written_by, 'sale', -m.micro / 1000000::numeric, 'till:' || p_day::text,
      'Till · ' || p_day::text, v_to - interval '1 second'
    from jsonb_to_recordset(p_moves) as m(id uuid, micro bigint, counted boolean) where not coalesce(m.counted, false);
  return 'saved';
exception when unique_violation then
  return 'exists';
end $$;

-- The tab owns its serving history. The stock ledger can lose moves when a
-- product is removed or renamed. A pre-existing serving has no entry, while
-- a serving added without a stock booking has an entry with empty products.
alter table public.pub_tabs add column till_rounds jsonb not null default '{}';

-- 0347 changes the tab before booking stock. Retire the newest servings
-- even if an intervening count means no stock can be returned.
create function public.pub_till_remember_rounds() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.status = 'void' then new.till_rounds := '{}'; return new; end if;
  -- Let 0345 reject malformed lines through its existing constraint.
  if new.status <> 'open' or new.lines = old.lines or not public.pub_tab_lines_valid(new.lines) then return new; end if;
  with was as (
    select left(md5((l->>'field') || chr(31) || (l->>'unitPence')), 16) as line, sum((l->>'quantity')::integer) as qty
    from jsonb_array_elements(old.lines) l group by 1
  ), now as (
    select left(md5((l->>'field') || chr(31) || (l->>'unitPence')), 16) as line, sum((l->>'quantity')::integer) as qty
    from jsonb_array_elements(new.lines) l group by 1
  ), kept as (
    select r.key, r.value, n.qty - split_part(split_part(r.key, ':', 4), '-', 1)::integer + 1 as remaining
    from jsonb_each(old.till_rounds) r join now n on n.line = split_part(r.key, ':', 3)
  ), rounds as (
    select key, jsonb_set(value, '{quantity}', to_jsonb(least(remaining, (value->>'quantity')::integer))) as value
    from kept where remaining > 0
    union all
    select 'tab:' || new.id || ':' || n.line || ':' || (coalesce(w.qty, 0) + 1) || '-' || n.qty
        || ':' || new.change_keys[cardinality(new.change_keys)],
      jsonb_build_object('quantity', n.qty - coalesce(w.qty, 0), 'products', '{}'::jsonb)
    from now n left join was w using (line)
    where n.qty > coalesce(w.qty, 0) and cardinality(new.change_keys) > 0
  )
  select coalesce(jsonb_object_agg(key, value), '{}') into new.till_rounds from rounds;
  return new;
end $$;
create trigger pub_till_rounds before update of lines on public.pub_tabs
  for each row execute function public.pub_till_remember_rounds();

-- Only actual inserts count. A failed booking rolls back the product snapshot
-- with its moves. Split moves share one sale key and one original quantity.
create function public.pub_till_record_sale() returns trigger
language plpgsql set search_path = '' as $$
declare
  sale text := split_part(new.key, '.', 1);
begin
  -- 0345 can be rolled back and reapplied independently of the ledger.
  if not exists (select from pg_attribute where attrelid = to_regclass('public.pub_tabs')
    and attname = 'till_rounds' and not attisdropped) then return null; end if;
  update public.pub_tabs t set till_rounds = jsonb_set(t.till_rounds, array[sale, 'products', s.line_key],
    to_jsonb(coalesce((t.till_rounds -> sale -> 'products' ->> s.line_key)::bigint, 0) - (new.tenths * 1000000)::bigint))
    from public.pub_stock_lines s
    where t.id = split_part(sale, ':', 2)::uuid and t.status = 'open' and t.till_rounds ? sale and s.id = new.line_id;
  return null;
end $$;
create trigger pub_till_sale after insert on public.pub_stock_moves
  for each row when (new.kind = 'sale' and new.tenths < 0 and new.key ~ '^tab:[0-9a-f-]{36}:[0-9a-f]{16}:')
  execute function public.pub_till_record_sale();
revoke all on function public.pub_till_remember_rounds(), public.pub_till_record_sale() from public, anon, authenticated, service_role;

-- Both owners and shifts use 0347. Keep its stock calculation intact and
-- attach the intended ingredients to the saved round in that transaction.
create function public.record_till_round(
  p_venue_ids text[], p_writers uuid[], p_actor uuid, p_id uuid, p_revision integer, p_status text, p_lines jsonb,
  p_key uuid, p_pours jsonb, p_grant uuid default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  answer jsonb;
begin
  if p_grant is not null then
    answer := public.work_pub_shift(p_grant,p_actor,p_venue_ids,p_writers,'change',
      jsonb_build_object('p_id',p_id,'p_revision',p_revision,'p_status',p_status,'p_lines',p_lines,'p_key',p_key,'p_pours',p_pours));
  else
    answer := public.change_pub_tab_stock(p_venue_ids,p_writers,p_actor,p_id,p_revision,p_status,p_lines,p_key,p_pours);
  end if;
  if answer->>'outcome' is distinct from 'saved' or p_status <> 'open' then return answer; end if;
  with drinks as (
    select distinct l->>'field' as field, l->>'unitPence' as price,
      left(md5((l->>'field') || chr(31) || (l->>'unitPence')), 16) as line
    from jsonb_array_elements(p_lines) l
  ), expected as (
    select d.line, coalesce(jsonb_agg(distinct k.product) filter(where k.product is not null), '[]') as products,
      coalesce(jsonb_object_agg(k.product,k.ml) filter(where k.product is not null and k.ml is not null), '{}') as recipe_ml,
      coalesce(jsonb_object_agg(k.product,k.measure) filter(where k.product is not null and k.measure>0), '{}') as intended
    from drinks d left join lateral (
      select p->>'product' as product, sum((p->>'micro')::bigint) as measure,
        max((p->>'ml')::numeric) as ml from jsonb_array_elements(p_pours) p
        where p->>'field'=d.field and p->>'unitPence'=d.price group by p->>'product'
    ) k on true group by d.line
  )
  update public.pub_tabs t set till_rounds = t.till_rounds || coalesce((
    select jsonb_object_agg(r.key, r.value || jsonb_build_object('expected', e.products, 'recipeMl', e.recipe_ml, 'intended', e.intended))
      from jsonb_each(t.till_rounds) r join expected e on e.line=split_part(r.key, ':', 3)
      where split_part(r.key, ':', 5)=p_key::text and not r.value ? 'expected'
    ), '{}') where t.id=p_id;
  return answer;
end $$;
revoke all on function public.record_till_round(text[],uuid[],uuid,uuid,integer,text,jsonb,uuid,jsonb,uuid)
  from public, anon, authenticated;
grant execute on function public.record_till_round(text[],uuid[],uuid,uuid,integer,text,jsonb,uuid,jsonb,uuid) to service_role;

create function public.pub_till_pours(p_tabs uuid[])
returns jsonb language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(r.value || jsonb_build_object('key', r.key) order by r.key), '[]')
  from (
    select e.key, e.value from public.pub_tabs t cross join lateral jsonb_each(t.till_rounds) e
    where t.id = any (p_tabs) and t.status = 'closed'
    limit 10001
  ) r
$$;

-- Compare consecutive physical counts with the ledger and any intervening
-- usage already covered by the later count. A day straddling a count cannot
-- be split into individual sales. Leave that line unknown.
create function public.pub_till_differences(p_lines uuid[], p_from timestamptz, p_to timestamptz)
returns table(line_id uuid, difference bigint)
language sql stable security definer set search_path = '' as $$
  select c.line_id, case when bool_or(a.unsplit) then null else
    sum(c.tenths - greatest(0, round(b.tenths + coalesce((
      select sum(m.tenths) from public.pub_stock_moves m where m.line_id = c.line_id
        and m.seq > b.seq and m.seq < c.seq), 0) - coalesce(a.used, 0))))::bigint end
  from public.pub_stock_moves c
  join lateral (
    select x.seq, x.tenths, x.created_at from public.pub_stock_moves x where x.line_id = c.line_id
      and x.seq < c.seq and x.kind = 'count' order by x.seq desc limit 1
  ) b on true
  left join lateral (
    select sum((d.counted_usage ->> c.line_id::text)::numeric / 1000000) as used,
      bool_or(bounds.start_at <= b.created_at or bounds.end_at > c.created_at) as unsplit
    from public.pub_till_saved_days d
    cross join lateral (select
      (d.trading_day + time '05:00') at time zone 'Europe/London' as start_at,
      ((d.trading_day + 1) + time '05:00') at time zone 'Europe/London' as end_at
    ) bounds
    where d.counted_usage ? c.line_id::text and bounds.end_at > b.created_at and bounds.start_at < c.created_at
  ) a on true
  where c.line_id = any (p_lines) and c.kind = 'count' and c.created_at >= p_from and c.created_at < p_to
  group by c.line_id
$$;
revoke all on function public.save_pub_till_day(text,text[],uuid[],uuid,date,jsonb,jsonb,uuid[],text), public.pub_till_cost_version(text[],uuid[],date),
  public.pub_till_pours(uuid[]), public.pub_till_differences(uuid[],timestamptz,timestamptz) from public, anon, authenticated;
grant execute on function public.save_pub_till_day(text,text[],uuid[],uuid,date,jsonb,jsonb,uuid[],text), public.pub_till_cost_version(text[],uuid[],date),
  public.pub_till_pours(uuid[]), public.pub_till_differences(uuid[],timestamptz,timestamptz) to service_role;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'posthog_reader') then
    revoke all on public.pub_till_days, public.pub_till_saved_days, public.pub_till_waste_gaps from posthog_reader;
    revoke all on function public.record_till_round(text[],uuid[],uuid,uuid,integer,text,jsonb,uuid,jsonb,uuid),
      public.pub_till_tabs_match(text[],date,uuid[]), public.pub_till_waste_unknown(text[],uuid[],date),
      public.pub_till_lost_tab(), public.pub_till_record_waste_gap(), public.pub_till_remember_rounds(),
      public.pub_till_record_sale() from posthog_reader;
    revoke all on function public.save_pub_till_day(text,text[],uuid[],uuid,date,jsonb,jsonb,uuid[],text), public.pub_till_cost_version(text[],uuid[],date),
      public.pub_till_pours(uuid[]), public.pub_till_differences(uuid[],timestamptz,timestamptz) from posthog_reader;
  end if;
end $$;

insert into pubmax_private.pub_till_start values (clock_timestamp());
commit;
