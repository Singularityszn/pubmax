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
  previous_hits timestamptz[];
begin
  loop
    select hits into previous_hits
      from public.rate_limits
     where key = p_key
       for update;
    exit when found;

    -- A concurrent first request can win the insert. Lock its row on the next pass.
    limited := 0 >= p_limit;
    insert into public.rate_limits (key, hits, expires_at)
    values (
      p_key,
      case when limited then '{}'::timestamptz[] else array[now()] end,
      now() + make_interval(secs => p_window_ms / 1000.0)
    )
    on conflict (key) do nothing;
    if found then return limited; end if;
  end loop;

  live := array(select hit from unnest(previous_hits) hit where hit > cutoff);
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
