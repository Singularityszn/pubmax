-- What goes into a mixed drink: its ingredients and the measure of each, so
-- the drink's cost follows the pub's invoices.
-- Apply only on the captain's instruction, after 0332.
--
-- These rows are one pub's private figures. No browser role, export view or
-- public page reads them.
--
-- `written_by` is the account of the operator who wrote the row, and it is
-- the only person a row names. The server answers a row only while that
-- account is a verified operator of the pub, so a later operator of the same
-- pub never reads an earlier operator's recipes. `written_by` is part of the
-- key, so rows of two operators never meet in one constraint.
--
-- THE ROWS LEAVE WITH THE ACCOUNT. `written_by` keys to the auth user with ON
-- DELETE CASCADE, so deleting an account deletes every recipe it wrote.
begin;

-- `field` is the drink and its serving, as the price list names it. `parts`
-- is a list of { productKey, ml }: a product from the pub's cost lines and
-- the millilitres of it in one drink. The newest row a pub reads for a drink
-- is that drink's ingredients.
create table public.pub_drink_specs (
  venue_id text not null check (char_length(venue_id) between 1 and 120),
  field text not null check (char_length(field) between 1 and 60),
  parts jsonb not null check (jsonb_typeof(parts) = 'array' and jsonb_array_length(parts) between 1 and 12),
  written_by uuid not null references auth.users (id) on delete cascade,
  updated_at timestamptz not null default now(),
  primary key (venue_id, field, written_by)
);
create index pub_drink_specs_written_by_idx on public.pub_drink_specs (written_by);

alter table public.pub_drink_specs enable row level security;
create policy pub_drink_specs_client_deny on public.pub_drink_specs
  as restrictive for all to anon, authenticated using (false) with check (false);
revoke all on public.pub_drink_specs from public, anon, authenticated, service_role;
grant select, insert, update, delete on public.pub_drink_specs to service_role;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'posthog_reader') then
    revoke all on public.pub_drink_specs from posthog_reader;
  end if;
end $$;

commit;
