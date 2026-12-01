-- Rollback cost: timestamp deletion marks can hide late messages or restore deleted ones.
begin;
drop function if exists public.record_conversation_message_page(uuid, text, uuid, uuid);
drop table if exists pubmax_private.conversation_message_reads;
drop function if exists public.delete_conversation_through_message(uuid, text, uuid);
grant execute on function public.delete_conversation_for_viewer(uuid, text, timestamptz) to service_role;
drop trigger if exists zz_messages_visibility_sequence on public.messages;
drop function if exists public.assign_message_visibility_sequence();
drop index if exists public.messages_conversation_visibility_idx;
alter table public.conversation_deletions drop column if exists deleted_sequence_text;
alter table public.conversation_deletions drop column if exists deleted_sequence;
alter table public.messages drop column if exists visibility_sequence_text;
alter table public.messages drop column if exists visibility_sequence;
drop table if exists pubmax_private.message_visibility_counters;
commit;
