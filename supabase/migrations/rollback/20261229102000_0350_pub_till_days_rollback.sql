-- Drops the daily reports and their till-only stock deductions. Physical counts
-- stay as recorded. Reimporting requires the original exports.
begin;
drop function if exists public.save_pub_till_day(text,text[],uuid[],uuid,date,jsonb,jsonb,uuid[]);
drop function if exists public.pub_till_pours(uuid[],uuid[]);
drop function if exists public.pub_till_differences(uuid[],timestamptz,timestamptz);
delete from public.pub_stock_moves where kind = 'sale' and key like 'till:%';
drop trigger if exists pub_till_waste_gap on public.pub_stock_lines;
drop function if exists public.pub_till_record_waste_gap();
drop table if exists public.pub_till_days, public.pub_till_saved_days, public.pub_till_waste_gaps;
commit;
