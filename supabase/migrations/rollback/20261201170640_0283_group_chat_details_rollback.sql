-- Drops group photo references and removes the in-chat records of details
-- changes. The current group names remain. Private stored photos stop serving.
begin;

drop function public.update_group_chat_details(uuid, text, text, boolean, uuid);
drop policy messages_group_event_member on public.messages;
drop policy conversations_group_photo_member on public.conversations;
delete from public.messages where group_event;
alter table public.messages drop column group_event;
alter table public.conversations drop constraint conversations_group_photo_chk,
  drop column group_photo_generation;

commit;
