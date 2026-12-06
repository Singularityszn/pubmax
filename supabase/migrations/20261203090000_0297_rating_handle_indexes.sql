-- Indexes for a person's own ratings. The points read counts the drinks and
-- the pubs one handle rated (lib/ratingsStore.ts, countDurableRatings):
--
--   select id, <ref> from public.<kind>_ratings
--    where handle in (<the handles the account wore>) and id > <cursor>
--    order by id limit 500
--
-- Neither table has an index that starts with handle, so each read walks the
-- primary key or scans the table. The mates board and leagues read points once
-- for each member, so the cost repeats for every row they rank. (handle, id)
-- answers the filter and the keyset order. Writes and every other read are
-- unchanged. This is a speed migration and nothing depends on it: the code
-- answers the same rows with or without it.
--
-- Plain `create index if not exists` inside the transaction, the 0180 pattern:
-- `concurrently` cannot run in a transaction block, and both tables are small
-- enough that the brief build lock is the cheaper risk than a half-applied file.

begin;

create index if not exists drink_ratings_handle_id_idx
  on public.drink_ratings (handle, id);

create index if not exists venue_ratings_handle_id_idx
  on public.venue_ratings (handle, id);

commit;
