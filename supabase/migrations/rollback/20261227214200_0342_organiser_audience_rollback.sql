-- Disable newsletter delivery first. This removes all subscriber consent, opt-outs and pending confirmations.
drop function public.organiser_audience(text,uuid,jsonb);
drop table pubmax_private.organiser_subscribers;
drop table pubmax_private.organiser_reviews;
