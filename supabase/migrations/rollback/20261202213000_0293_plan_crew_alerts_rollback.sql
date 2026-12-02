-- Removes Plan update Activity rows. Crew invitations and join rows remain.
begin;

drop function if exists public.plan_alert_targets(uuid[], uuid);
delete from public.notifications where kind = 'plan_updated';
alter table public.notifications
  drop constraint notifications_kind_chk,
  add constraint notifications_kind_chk
    check (kind in (
      'follow', 'reaction', 'comment', 'crawl_save',
      'crew_join_request', 'crew_join_accepted'
    ));

commit;
