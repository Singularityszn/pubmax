-- Rollback for 0344. It removes the fact that a tab's sale is on the stock record. It removes no tab and no stock
-- move. Roll the app back first: an app that books sales reads this column, and without it books nothing.
-- If 0344 is applied again later, it marks every closed tab as booked, so no sale is booked twice.
begin;

drop function if exists public.mark_pub_tab_stock_booked(text[], uuid[], uuid);
alter table public.pub_tabs
  drop constraint if exists pub_tabs_stock_booked_closed,
  drop column if exists stock_booked_at;

commit;
