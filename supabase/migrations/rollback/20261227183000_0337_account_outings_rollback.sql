-- Rollback permanently removes hosted dates, attendance, preferences, permissions and calendar subscriptions.
drop function public.outing_store(text,uuid,jsonb);
drop table pubmax_private.outing_guests;
drop function pubmax_private.forget_outing_guest();
drop table pubmax_private.outing_follows;
drop table pubmax_private.outing_dates;
drop table pubmax_private.outing_clubs;
