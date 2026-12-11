-- Social lookup is public only after the owner opts in for this link.
-- Existing service-role-only access to this table remains unchanged.
alter table public.external_social_accounts
  add column discoverable boolean not null default false;

create index external_social_accounts_discoverable_username_idx
  on public.external_social_accounts (lower(username))
  where discoverable and provider <> 'website';

-- Replacing a username never transfers consent to the replacement account.
create function pubmax_private.reset_social_handle_discovery()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.username is distinct from old.username then
    new.discoverable := false;
  end if;
  return new;
end;
$$;
revoke all on function pubmax_private.reset_social_handle_discovery() from public, anon, authenticated;
create trigger reset_social_handle_discovery
  before update on public.external_social_accounts
  for each row execute function pubmax_private.reset_social_handle_discovery();
