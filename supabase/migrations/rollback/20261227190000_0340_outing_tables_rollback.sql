-- Removes in-app requests, holds and replies. Keeps all dates and registrations gated without a table.
begin;
drop function public.outing_table(text,uuid,text[],jsonb);
drop trigger protect_outing_table on public.table_requests;
drop function pubmax_private.protect_outing_table();
drop function pubmax_private.outing_table_free(uuid,timestamptz,timestamptz,text[],uuid,uuid);
drop function pubmax_private.ordinary_table_end(timestamptz,text[]);
drop trigger reset_outing_table on pubmax_private.outing_dates;
drop function pubmax_private.reset_outing_table();
drop index pubmax_private.outing_table_venue;
drop index pubmax_private.outing_table_area;
alter table pubmax_private.outing_dates drop column table_id, drop column table_revision,
  drop column table_status, drop column table_size, drop column table_area;
commit;
