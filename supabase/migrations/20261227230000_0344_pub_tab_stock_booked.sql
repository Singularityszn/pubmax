-- A closed tab's sale goes on the pub's stock record once.
-- Apply only on the captain's instruction. It needs 0341 (the tabs). The stock
-- record itself is 0340, and this migration does not read it.
--
-- When a tab closes, the server books what it sold on the stock record: one
-- move for each product, under a key that names the tab. A stock line books
-- one move for a key, so a sale is never booked twice. `stock_booked_at` is the
-- other half. It says the sale is on the record, or that the tab had nothing to
-- book. A closed tab without it is a tab whose stock write did not finish, and
-- the next read of the pub's tabs books it again with the same keys.
--
-- The column holds a time. It names no person and no figure, and no browser
-- role reads it: the grants of 0341 stay as they are.
--
-- A TAB THAT CLOSED BEFORE THIS MIGRATION IS MARKED NOW AND IS NEVER BOOKED.
-- Its sale was not on the record when the pub last counted, so the count
-- already holds what it poured.
begin;

alter table public.pub_tabs
  add column stock_booked_at timestamptz,
  add constraint pub_tabs_stock_booked_closed check (stock_booked_at is null or status = 'closed');

update public.pub_tabs set stock_booked_at = now() where status = 'closed';

-- The one way to say a tab's sale is booked. It marks a closed tab the pub
-- holds, once: a second call changes nothing, and an open or void tab is never
-- marked. `p_venue_ids` and `p_writers` are the pub's ids and the accounts that
-- run it now, as in `change_pub_tab`.
create function public.mark_pub_tab_stock_booked(p_venue_ids text[], p_writers uuid[], p_id uuid) returns void
language sql security definer set search_path = '' as $$
  update public.pub_tabs t set stock_booked_at = now()
    where t.id = p_id and t.venue_id = any (p_venue_ids) and t.written_by = any (p_writers)
      and t.status = 'closed' and t.stock_booked_at is null;
$$;

revoke all on function public.mark_pub_tab_stock_booked(text[], uuid[], uuid) from public, anon, authenticated;
grant execute on function public.mark_pub_tab_stock_booked(text[], uuid[], uuid) to service_role;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'posthog_reader') then
    revoke all on function public.mark_pub_tab_stock_booked(text[], uuid[], uuid) from posthog_reader;
  end if;
end $$;

commit;
