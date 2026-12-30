-- Existing orders survive. Updated clients cannot save calculated drafts until 0351 returns.
drop function if exists public.save_pub_order_draft(text,text[],uuid,text,text,jsonb,uuid[],text,integer);
