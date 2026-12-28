-- Restores the extra row update on every repeated check. Existing budgets are unchanged.
begin;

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

commit;
