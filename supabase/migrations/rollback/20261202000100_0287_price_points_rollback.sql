-- Removes the new price awards. Prices and Pint Drops remain.
begin;
drop trigger price_points_capture on public.community_prices;
drop trigger price_points_award on public.pint_drops;
drop function pubmax_private.capture_price_points_write();
drop function pubmax_private.award_pint_price_points();
drop function pubmax_private.reverse_price_points(bigint);
drop function pubmax_private.credit_price_points(bigint, uuid, text, integer, timestamptz);
drop function pubmax_private.previous_price_points(text, timestamptz, uuid, uuid);
drop function public.read_price_points(uuid, uuid);
drop function public.price_points_earned(uuid, uuid);
drop table pubmax_private.price_points_ledger;
drop table pubmax_private.price_point_writes;
commit;
