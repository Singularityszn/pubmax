-- Removes the confirmed menu lines. The dated drops and their photos remain.
alter table public.pint_drops drop column if exists menu_prices;
