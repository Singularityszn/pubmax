-- PUBMAXX asks no age question, so a private details save carries no date of
-- birth. A row may now hold a full name or gender without one. Stored dates
-- stay as recorded. Nothing is backfilled or deleted.
begin;
alter table public.private_account_identities alter column date_of_birth drop not null;
commit;
