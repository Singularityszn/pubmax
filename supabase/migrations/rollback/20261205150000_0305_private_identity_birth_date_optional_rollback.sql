-- Restores NOT NULL on the private date of birth. It refuses to run while any
-- row has no date, because a backfilled date would claim an answer nobody gave.
-- Restore the application first, then delete or keep those rows by a captain
-- decision before you run this.
begin;
do $$
begin
  if exists (select 1 from public.private_account_identities where date_of_birth is null) then
    raise exception 'private_account_identities has rows without a date of birth; resolve them before rollback';
  end if;
end $$;
alter table public.private_account_identities alter column date_of_birth set not null;
commit;
