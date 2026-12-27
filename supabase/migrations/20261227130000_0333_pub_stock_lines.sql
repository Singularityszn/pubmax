-- The short list of what a pub keeps in stock: its par and its latest count.
-- Apply only on the captain's instruction.
--
-- These rows are one pub's private figures. No browser role, export view or
-- public page reads them. Nothing here names a person, and no row holds a
-- supplier's phone number, email or address.
begin;

-- `par_tenths` and `count_tenths` are packs in tenths: 25 is two and a half.
-- `line_key` is the name and pack in lower case, so one product is one line.
-- `tied` marks a line the pub must buy from its landlord.
create table public.pub_stock_lines (
  id uuid primary key default gen_random_uuid(),
  venue_id text not null check (char_length(venue_id) between 1 and 120),
  name text not null check (char_length(name) between 1 and 120),
  supplier text not null check (char_length(supplier) between 1 and 80),
  pack text not null check (char_length(pack) between 1 and 40),
  line_key text not null check (char_length(line_key) between 3 and 170),
  par_tenths integer not null check (par_tenths between 1 and 9990),
  tied boolean not null default false,
  count_tenths integer check (count_tenths between 0 and 9990),
  counted_at timestamptz,
  created_at timestamptz not null default now(),
  unique (venue_id, line_key),
  check ((count_tenths is null) = (counted_at is null))
);

alter table public.pub_stock_lines enable row level security;
create policy pub_stock_lines_client_deny on public.pub_stock_lines
  as restrictive for all to anon, authenticated using (false) with check (false);
revoke all on public.pub_stock_lines from public, anon, authenticated, service_role;
grant select, insert, update, delete on public.pub_stock_lines to service_role;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'posthog_reader') then
    revoke all on public.pub_stock_lines from posthog_reader;
  end if;
end $$;

commit;
