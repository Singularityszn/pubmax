-- Removes staff access and invitations. Existing tabs, counts and sales stay.
begin;
drop function public.work_pub_shift(uuid, uuid, text[], uuid[], text, jsonb);
drop trigger pub_staff_move_author on public.pub_stock_moves;
drop function public.pub_staff_move_author();
drop trigger pub_staff_end on public.venue_operators;
drop table public.pub_staff;
drop function public.guard_pub_staff();
commit;
