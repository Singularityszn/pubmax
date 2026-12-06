-- Recreates the AgentMarxet table shapes with no rows. To restore the 7 rows,
-- load pubmaxx-recovery snapshots/2026-12-05/agentmarxet/*.csv after this runs.
begin;

create table public.catalogue_items (
  id text primary key,
  name text not null,
  garment text not null,
  colour text not null,
  pattern text not null,
  motif text not null,
  price_pence integer not null,
  pit_to_pit_mm integer,
  fulfilment text not null default 'collection',
  revision integer not null default 1
);

create table public.wallet (
  id text primary key,
  balance_pence integer not null
);

create table public.missions (
  id uuid primary key,
  transcript text not null,
  requirement jsonb not null,
  status text not null,
  grok jsonb,
  created_at timestamptz not null,
  photo_mime text,
  photo_base64 text,
  photo_match jsonb
);

create table public.offers (
  id uuid primary key,
  mission_id uuid not null unique,
  item_id text not null,
  price_pence integer not null,
  pit_to_pit_mm integer not null,
  fulfilment text not null,
  status text not null
);

create table public.sandbox_orders (
  id uuid primary key,
  offer_id uuid not null unique,
  mission_id uuid not null,
  item_id text not null,
  label text not null,
  price_pence integer not null,
  created_at timestamptz not null
);
create index sandbox_orders_item_id_idx on public.sandbox_orders (item_id);

create table public.commission_briefs (
  id uuid primary key,
  mission_id uuid not null unique,
  confirmed boolean not null,
  summary text not null,
  wassist jsonb,
  created_at timestamptz not null
);

create table public.seller_tasks (
  id uuid primary key,
  mission_id uuid not null references public.missions(id),
  item_id text not null,
  attribute text not null,
  status text not null,
  submitted_text text,
  unit text,
  value_mm integer,
  method text,
  draft_text text,
  wassist jsonb,
  created_at timestamptz not null
);
create index seller_tasks_created_at_idx on public.seller_tasks (created_at);

create table public.wassist_deliveries (
  delivery_id text primary key,
  received_at timestamptz not null default now()
);

alter table public.catalogue_items enable row level security;
alter table public.wallet enable row level security;
alter table public.missions enable row level security;
alter table public.offers enable row level security;
alter table public.sandbox_orders enable row level security;
alter table public.commission_briefs enable row level security;
alter table public.seller_tasks enable row level security;
alter table public.wassist_deliveries enable row level security;

revoke all on public.catalogue_items, public.wallet, public.missions, public.offers,
  public.sandbox_orders, public.commission_briefs, public.seller_tasks, public.wassist_deliveries
  from anon, authenticated;

commit;
