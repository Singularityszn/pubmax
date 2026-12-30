-- Removes staff access and invitations. Existing tabs, counts and sales stay.
begin;
drop function public.work_pub_shift(uuid, uuid, text[], uuid[], text, jsonb);
drop function public.manage_pub_staff(text[],uuid,text,uuid,uuid,text);
drop function pubmax_private.shift_claim(text[],uuid);
drop trigger pub_staff_move_author on public.pub_stock_moves;
drop function public.pub_staff_move_author();
drop trigger pub_staff_end on public.venue_operators;
drop trigger pub_staff_new_claim on public.venue_operators;
drop function pubmax_private.retire_alias_staff();
drop table public.pub_staff;
drop function public.guard_pub_staff();
commit;
