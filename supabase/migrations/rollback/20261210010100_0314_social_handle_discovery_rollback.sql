-- Cost: removes each link's discovery consent. All links become unsearchable.
drop trigger if exists reset_social_handle_discovery on public.external_social_accounts;
drop function if exists pubmax_private.reset_social_handle_discovery();
drop index if exists public.external_social_accounts_discoverable_username_idx;
alter table public.external_social_accounts drop column if exists discoverable;
