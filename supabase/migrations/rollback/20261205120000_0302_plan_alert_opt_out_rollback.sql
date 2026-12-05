-- Removes the server-side Plan alert opt-out. Recorded opt-outs are lost, and
-- message-bound devices stop receiving Plan, host RSVP, Crew and start-change
-- alerts until 0302 is applied again, because delivery fails closed without it.
begin;

alter table public.message_notification_preferences drop column plan_alerts_off;

commit;
