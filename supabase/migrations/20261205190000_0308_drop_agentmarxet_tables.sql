-- The AgentMarxet hackathon tables (remote migration askback_init) belong to
-- another app. No PubMaxx code, function, view, trigger or policy uses them.
-- Rows were exported to pubmaxx-recovery snapshots/2026-12-05/agentmarxet.
-- A fresh database never had them, so every drop is guarded.
begin;

drop table if exists public.seller_tasks;
drop table if exists public.commission_briefs;
drop table if exists public.sandbox_orders;
drop table if exists public.offers;
drop table if exists public.missions;
drop table if exists public.catalogue_items;
drop table if exists public.wallet;
drop table if exists public.wassist_deliveries;

commit;
