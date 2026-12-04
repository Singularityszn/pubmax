-- Restores NOT NULL on the Pal attestation time. It refuses to run while any
-- Pal has no attestation, because a backfilled time would claim an 18+
-- confirmation nobody gave. Restore the application first, then delete or
-- keep those Pals by a captain decision before you run this.
begin;
do $$
begin
  if exists (select 1 from public.pub_pals where adult_attested_at is null) then
    raise exception 'pub_pals has Pals without an adult attestation; resolve them before rollback';
  end if;
end $$;
alter table public.pub_pals alter column adult_attested_at set not null;
commit;
