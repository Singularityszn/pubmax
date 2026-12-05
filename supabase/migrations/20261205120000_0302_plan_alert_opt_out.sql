-- Records an account's Plan alert opt-out on the server, so message-bound
-- devices can skip Plan, host RSVP, Crew and start-change alerts after the
-- person turns Plan alerts off. The table stays service-role only.
begin;

alter table public.message_notification_preferences
  add column plan_alerts_off boolean not null default false;

commit;
