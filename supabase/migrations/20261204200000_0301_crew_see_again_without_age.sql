-- Crew see-again asks no age question. The participant check keeps the active
-- account and live claimed handle. Crew access, attendance, blocks and mutes
-- still decide each read and write.
begin;
create or replace function public._see_again_adult(p_account uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.private_social_accounts a
    join auth.users u on u.id=a.supabase_user_id
    join public.profiles p on p.id=a.profile_id and p.user_id=u.id and p.tombstoned_at is null
    where a.id=p_account and a.ownership_state='active' and p.handle is not null);
$$;
commit;
