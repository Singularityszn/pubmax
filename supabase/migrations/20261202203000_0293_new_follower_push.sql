begin;

alter table public.message_notification_preferences
  add column new_followers boolean not null default true;

create function public.new_follower_push_targets(p_user_id uuid)
returns table (token text)
language sql stable security invoker set search_path = ''
as $$
  select subscription.token
  from public.message_push_subscriptions subscription
  join public.message_notification_preferences preferences using (user_id)
  where subscription.user_id = p_user_id
    and preferences.enabled
    and preferences.new_followers
    and public.message_notification_session_active(p_user_id, subscription.session_id)
  order by subscription.updated_at desc
  limit 20;
$$;

revoke all on function public.new_follower_push_targets(uuid) from public, anon, authenticated;
grant execute on function public.new_follower_push_targets(uuid) to service_role;

commit;
