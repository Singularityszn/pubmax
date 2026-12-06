-- Move expiry cleanup off the request path. The scheduled job deletes at most 1000 unlocked rows per run.
begin;

create or replace function public.prune_expired_rate_limits()
returns bigint
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  removed bigint;
begin
  with expired as (
    select key from public.rate_limits
    where expires_at <= now()
    order by expires_at, key
    limit 1000
    for update skip locked
  )
  delete from public.rate_limits r using expired
  where r.key = expired.key;
  get diagnostics removed = row_count;
  return removed;
end;
$$;

create or replace function public.check_rate_limit(
  p_key text,
  p_limit integer,
  p_window_ms integer
)
returns boolean
language plpgsql
set search_path = public, pg_temp
as $$
declare
  cutoff timestamptz := now() - make_interval(secs => p_window_ms / 1000.0);
  live timestamptz[];
  limited boolean;
begin

  insert into public.rate_limits (key, expires_at)
  values (
    p_key,
    now() + make_interval(secs => p_window_ms / 1000.0)
  )
  on conflict (key) do update
    set key = excluded.key;

  select array(
           select hit
             from unnest(r.hits) hit
            where hit > cutoff
         )
    into live
    from public.rate_limits r
   where r.key = p_key
   for update;

  limited := cardinality(live) >= p_limit;

  update public.rate_limits
     set hits = case when limited then live else live || now() end,
         updated_at = now(),
         expires_at = case
           when limited then expires_at
           else now() + make_interval(secs => p_window_ms / 1000.0)
         end
   where key = p_key;

  return limited;
end;
$$;

create or replace function public.charge_round_price_line(
  p_actor text,
  p_key text,
  p_limit integer,
  p_line_index integer,
  p_spend_id uuid,
  p_window_ms integer
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_items jsonb;
  v_owner text;
  v_receipt_actor text;
  v_cutoff timestamptz;
  v_live timestamptz[];
begin
  if
    nullif(trim(p_actor), '') is null
    or nullif(trim(p_key), '') is null
    or p_limit < 0
    or p_line_index < 0
    or p_window_ms <= 0
  then
    return 'forbidden';
  end if;

  select items, promotion_actor
    into v_items, v_owner
    from public.round_spends
   where id = p_spend_id
   for update;

  if not found or v_owner is distinct from p_actor then
    return 'forbidden';
  end if;

  select actor
    into v_receipt_actor
    from public.round_price_line_charges
   where spend_id = p_spend_id
     and line_index = p_line_index;

  if found then
    return case
      when v_receipt_actor = p_actor then 'already_charged'
      else 'forbidden'
    end;
  end if;

  if
    p_line_index >= jsonb_array_length(v_items)
    or v_items->p_line_index->>'promotionStatus' <> 'pending'
  then
    return 'forbidden';
  end if;

  v_cutoff := now() - make_interval(secs => p_window_ms / 1000.0);

  insert into public.rate_limits (key, expires_at)
  values (
    p_key,
    now() + make_interval(secs => p_window_ms / 1000.0)
  )
  on conflict (key) do update
    set key = excluded.key;

  select array(
           select hit
             from unnest(r.hits) hit
            where hit > v_cutoff
         )
    into v_live
    from public.rate_limits r
   where r.key = p_key
   for update;

  if cardinality(v_live) >= p_limit then
    update public.rate_limits
       set hits = v_live,
           updated_at = now()
     where key = p_key;
    return 'limited';
  end if;

  insert into public.round_price_line_charges (
    spend_id,
    line_index,
    actor
  )
  values (
    p_spend_id,
    p_line_index,
    p_actor
  );

  update public.rate_limits
     set hits = v_live || now(),
         updated_at = now(),
         expires_at = now() + make_interval(secs => p_window_ms / 1000.0)
   where key = p_key;

  return 'charged';
end;
$$;

do $migration$
begin
  if not exists (select 1 from pg_available_extensions where name = 'pg_cron')
    or current_setting('cron.database_name', true) is null then
    raise notice 'pg_cron is unavailable; rate limit cleanup requires a scheduler';
    return;
  end if;
  execute 'create extension if not exists pg_cron with schema pg_catalog';
  perform cron.schedule('pubmax-prune-rate-limits', '* * * * *',
    $job$select public.prune_expired_rate_limits()$job$);
end
$migration$;

commit;
