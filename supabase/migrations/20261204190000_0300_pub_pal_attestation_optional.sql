-- Pal creation asks no age question, so a new Pal has no adult attestation.
-- Existing attestation times stay as recorded. Nothing is backfilled.
begin;
alter table public.pub_pals alter column adult_attested_at drop not null;
commit;
