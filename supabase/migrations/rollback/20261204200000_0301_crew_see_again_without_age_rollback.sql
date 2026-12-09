-- Restores the 0250 participant check: a stored date of birth decides, otherwise
-- a recorded adult self-assertion passes.
begin;
create or replace function public._see_again_adult(p_account uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.private_social_accounts a
    join auth.users u on u.id=a.supabase_user_id
    join public.profiles p on p.id=a.profile_id and p.user_id=u.id and p.tombstoned_at is null
    left join public.private_account_identities i on i.user_id=u.id
    left join public.adult_self_assertions s on s.user_id=u.id
    where a.id=p_account and a.ownership_state='active' and p.handle is not null
    and case when i.date_of_birth is not null then
      pg_catalog.isfinite(i.date_of_birth) and i.date_of_birth>=date '0001-01-01' and
      extract(year from (clock_timestamp() at time zone 'Europe/London'))-extract(year from i.date_of_birth)
        - case when to_char(clock_timestamp() at time zone 'Europe/London','MMDD')<to_char(i.date_of_birth,'MMDD') then 1 else 0 end >=18
      else s.asserted_at is not null and pg_catalog.isfinite(s.asserted_at) end);
$$;
commit;
