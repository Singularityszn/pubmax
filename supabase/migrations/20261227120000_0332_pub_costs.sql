-- What a pub pays its suppliers, and which cost belongs to which drink.
-- Apply only on the captain's instruction.
--
-- These rows are one pub's private figures. No browser role, export view or
-- public page reads them.
--
-- Each row records the account that wrote it in `written_by`. The app reads a
-- row only while that account is a verified operator of the pub, so a later
-- operator of the same pub never reads an earlier operator's costs. A revoke
-- hides the rows and deletes none. `written_by` is part of each key, so rows
-- of two operators never meet in one constraint. Nothing else names a person.
--
-- THE ROWS LEAVE WITH THE ACCOUNT. `written_by` keys to the auth user with ON
-- DELETE CASCADE, so deleting an account deletes every row it wrote.
begin;

-- One invoice line the operator confirmed. `cost_pence` is the net cost of
-- the whole line, and `product_key` is the product and pack in lower case.
create table public.pub_cost_lines (
  id uuid primary key default gen_random_uuid(),
  venue_id text not null check (char_length(venue_id) between 1 and 120),
  written_by uuid not null references auth.users (id) on delete cascade,
  supplier text not null check (char_length(supplier) between 1 and 80),
  product text not null check (char_length(product) between 1 and 120),
  pack text not null check (char_length(pack) between 1 and 40),
  product_key text not null check (char_length(product_key) between 3 and 170),
  quantity integer not null check (quantity between 1 and 999),
  cost_pence integer not null check (cost_pence between 1 and 5000000),
  invoice_date date not null,
  created_at timestamptz not null default now()
);
create index pub_cost_lines_venue_idx on public.pub_cost_lines (venue_id, invoice_date desc, created_at desc);
create index pub_cost_lines_written_by_idx on public.pub_cost_lines (written_by);

-- The product a drink on the pub's list is poured from. `field` is the drink
-- and its serving, as the price list names it. Two staff of one pub may each
-- hold a row for one drink: the newest `written_at` is the pub's link.
create table public.pub_drink_costs (
  venue_id text not null check (char_length(venue_id) between 1 and 120),
  field text not null check (char_length(field) between 1 and 60),
  written_by uuid not null references auth.users (id) on delete cascade,
  product_key text not null check (char_length(product_key) between 3 and 170),
  written_at timestamptz not null default now(),
  primary key (venue_id, field, written_by)
);
create index pub_drink_costs_written_by_idx on public.pub_drink_costs (written_by);

-- The newest row is the pub's settings. A null setting is the app's default:
-- the waste on a keg, and the spirit single of the pub's country.
create table public.pub_cost_settings (
  venue_id text not null check (char_length(venue_id) between 1 and 120),
  written_by uuid not null references auth.users (id) on delete cascade,
  draught_loss_percent smallint check (draught_loss_percent between 0 and 25),
  spirit_measure_ml numeric(3, 1) check (spirit_measure_ml in (25, 35, 35.5)),
  written_at timestamptz not null default now(),
  primary key (venue_id, written_by)
);
create index pub_cost_settings_written_by_idx on public.pub_cost_settings (written_by);

do $$
declare t text;
begin
  foreach t in array array['pub_cost_lines', 'pub_drink_costs', 'pub_cost_settings'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy %I on public.%I as restrictive for all to anon, authenticated using (false) with check (false)', t || '_client_deny', t);
    execute format('revoke all on public.%I from public, anon, authenticated, service_role', t);
    execute format('grant select, insert, delete on public.%I to service_role', t);
    if exists (select 1 from pg_roles where rolname = 'posthog_reader') then
      execute format('revoke all on public.%I from posthog_reader', t);
    end if;
  end loop;
end $$;
grant update on public.pub_drink_costs, public.pub_cost_settings to service_role;

commit;
