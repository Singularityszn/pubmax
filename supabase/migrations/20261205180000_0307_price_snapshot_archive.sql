-- Holds the dated drink and food price snapshots retained as
-- public/data/{drink,food}_price_updates/prices_YYYYMMDD.json. One row per
-- snapshot file keeps its envelope, and one row per price keeps the row as
-- written. scripts/import_price_snapshots.mjs loads them. Service role only.
begin;

create table public.price_snapshots (
  source_file text primary key
    check (source_file ~ '^(drink|food)_price_updates/prices_[0-9]{8}\.json$'),
  kind text not null check (kind in ('drink', 'food')),
  snapshot_date date not null,
  generated_at timestamptz,
  envelope jsonb not null check (jsonb_typeof(envelope) = 'object' and not envelope ? 'updates'),
  row_count integer not null check (row_count >= 0),
  imported_at timestamptz not null default now(),
  check (source_file like kind || '_price_updates/%')
);

create table public.price_snapshot_rows (
  source_file text not null references public.price_snapshots (source_file) on delete cascade,
  row_index integer not null check (row_index >= 0),
  row_data jsonb not null check (jsonb_typeof(row_data) = 'object'),
  primary key (source_file, row_index)
);

alter table public.price_snapshots enable row level security;
alter table public.price_snapshot_rows enable row level security;
revoke all on public.price_snapshots, public.price_snapshot_rows from public, anon, authenticated, service_role;
grant select, insert, delete on public.price_snapshots, public.price_snapshot_rows to service_role;

commit;
