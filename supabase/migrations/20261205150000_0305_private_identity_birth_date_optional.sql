-- Date of birth is optional private data that the owner can add, change, or
-- clear. It never gates anything. A row may hold a name or gender without a
-- date. Stored dates stay as recorded. Nothing is backfilled or deleted.
begin;
alter table public.private_account_identities alter column date_of_birth drop not null;
commit;
